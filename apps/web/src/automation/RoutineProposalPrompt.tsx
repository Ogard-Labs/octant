import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { AutomationClient } from "@octant/client-runtime";
import type {
  RoutineAgentRequest,
  RoutineChangeRequest,
  RoutineFinishWaitProposal,
} from "@octant/contracts/automation";
import { accessLevelPhrase } from "@octant/domain/access-level-names";
import { useCallback, useContext, useEffect, useState } from "react";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useRequestRereadMs,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { samePollingData } from "../polling/samePollingData";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { useSayInThread } from "../shell/threadNotices";
import { ThreadFocusRequestContext } from "../transcript/threadAsks";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import {
  automationMissedRunPolicyLabel,
  formatAutomationInstant,
} from "@octant/domain/automation-center-model";
import { routineScheduleLabel, threadWaitPhrase } from "@octant/domain/routine-presentation";

const ACTIVE_PROPOSAL_POLL_MS = 500;
const IDLE_PROPOSAL_POLL_MS = 5_000;

/** Why an answer did not take effect, said on the card it was given on. */
interface AnswerFailure {
  readonly proposalId: string;
  readonly text: string;
  /** The host took the answer and could not act on it, so its card may be gone. */
  readonly refused: boolean;
}

/**
 * A routine this thread's agent proposed, waiting on the host for the person,
 * as one of the cards that ask above the composer: the agent's call waits on
 * the answer. It says exactly what would run and when; nothing exists until
 * its one click, which the host performs as this window. Dismissing it
 * declines, so the agent hears no and nothing is created. A request to pause
 * or archive a routine this thread started shows the same way and changes
 * nothing until its one click, which pauses or archives it as this window.
 * The host lists only this window's requests; the open thread's are shown,
 * oldest first.
 */
export function RoutineProposalPrompt(props: {
  readonly client: Pick<AutomationClient, "decideProposal" | "listProposals"> | undefined;
  readonly threadId: string | undefined;
  /** A running turn is polled often, because its call is waiting on the answer. */
  readonly turnActive: boolean;
  readonly className?: string;
}) {
  const { client, threadId, turnActive } = props;
  const [proposals, setProposals] = useState<ReadonlyArray<RoutineAgentRequest>>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<AnswerFailure>();
  const sayInThread = useSayInThread();
  const revision = useThreadActivityRevision("toolApprovals");

  useEffect(() => {
    setProposals([]);
    setFailure(undefined);
  }, [client, threadId]);

  // The host can use a proposal up and still not manage what it asked for: with
  // the card gone, the thread's pill says why.
  const failedCardStands =
    failure !== undefined &&
    proposals.some((proposal) => String(proposal.proposalId) === failure.proposalId);
  useEffect(() => {
    if (failure === undefined || !failure.refused || failedCardStands || threadId === undefined) {
      return;
    }
    setFailure(undefined);
    sayInThread?.(threadId, {
      tone: "danger",
      title: "Couldn't act on your answer",
      text: failure.text,
    });
  }, [failedCardStands, failure, sayInThread, threadId]);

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
    useRequestRereadMs(
      turnActive
        ? ACTIVE_PROPOSAL_POLL_MS
        : revision === undefined
          ? IDLE_PROPOSAL_POLL_MS
          : THREAD_ACTIVITY_RECOVERY_MS,
    ),
  );

  const focusRequestId = useContext(ThreadFocusRequestContext)?.requestId;
  const pending =
    (focusRequestId === undefined
      ? undefined
      : proposals.find((proposal) => String(proposal.proposalId) === focusRequestId)) ??
    proposals[0];
  if (client === undefined || pending === undefined) return null;

  async function decide(decision: "confirm" | "decline") {
    if (pending === undefined || client === undefined || busy) return;
    setBusy(true);
    setFailure(undefined);
    const answered = String(pending.proposalId);
    try {
      const outcome = await client.decideProposal({
        proposalId: pending.proposalId,
        decision,
      });
      if (
        outcome.kind === "routine-proposal-answer-unrecorded" ||
        outcome.kind === "automation-command-failed"
      ) {
        // The host could not record or act on the answer: the failure reads
        // on the still-answerable card, as on the phone. A proposal the host
        // did consume leaves the list on the next refresh, and the failure
        // goes to the thread's pill.
        setFailure({ proposalId: answered, text: outcome.message, refused: true });
      } else {
        // A recorded answer takes the proposal off the host's list; the
        // agent's tool result says what happened, and a created routine
        // appears in this thread's Environment.
        setProposals((current) =>
          current.filter((proposal) => proposal.proposalId !== pending.proposalId),
        );
      }
    } catch {
      setFailure({
        proposalId: answered,
        text: "Your answer could not be sent. The proposal is still waiting; try again.",
        refused: false,
      });
    } finally {
      setBusy(false);
    }
  }

  const error = failure?.proposalId === String(pending.proposalId) ? failure.text : undefined;
  const card = {
    busy,
    decide,
    error,
    ...(props.className === undefined ? {} : { className: props.className }),
  };
  if ("kind" in pending) {
    if (pending.kind === "routine-finish-wait-proposal") {
      return <RoutineFinishWaitCard {...card} proposal={pending} />;
    }
    return <RoutineChangeCard {...card} request={pending} />;
  }
  const inThisThread = pending.targetPolicy === "same-thread";
  const followUp = inThisThread && pending.trigger.kind === "once";
  // The level is the proposing turn's, stored on the proposal. A text thread has
  // nothing to change, so it has none. Without one, a run in this thread takes
  // the thread's level when it runs and a new thread asks first.
  const levelClause =
    pending.mode === THREAD_ROUTE.text
      ? ""
      : pending.runLevel !== undefined
        ? `, ${accessLevelPhrase(pending.runLevel)}`
        : inThisThread
          ? ", at this thread's level when it runs"
          : ", asking first";
  const schedule =
    pending.trigger.kind === "weekly-local"
      ? `${routineScheduleLabel(pending.trigger)} (${pending.trigger.timeZone})`
      : routineScheduleLabel(pending.trigger);
  return (
    <OctantApprovalCard
      actions={
        <>
          <AskAnswer
            aria-label={`Dismiss ${pending.displayName}`}
            disabled={busy}
            onClick={() => void decide("decline")}
            tone="way-out"
          >
            Dismiss
          </AskAnswer>
          <AskAnswer disabled={busy} onClick={() => void decide("confirm")} tone="proceed">
            {followUp ? "Schedule follow-up" : "Create automation"}
          </AskAnswer>
        </>
      }
      {...(props.className === undefined ? {} : { className: props.className })}
      context={
        <>
          <p className="oct-row-detail">
            {followUp
              ? `Once, ${formatAutomationInstant(pending.firstRunAt)}. It sends this prompt as a new turn in this thread${levelClause}, and is skipped if the thread is busy, settled, or archived by then.`
              : inThisThread
                ? `${schedule} · First run ${formatAutomationInstant(pending.firstRunAt)} · ${automationMissedRunPolicyLabel(pending.missedRunPolicy)}. Each run is a new turn in this thread${pending.sessionPolicy === "fresh-each-run" ? " on a fresh session" : ""} with this prompt${levelClause}.${pending.playbookName === undefined ? "" : ` Each run first starts the playbook ${pending.playbookName}.`}`
                : `${schedule} · First run ${formatAutomationInstant(pending.firstRunAt)} · ${automationMissedRunPolicyLabel(pending.missedRunPolicy)}. Each run starts a new thread in this Project with this prompt${levelClause}.`}
          </p>
          <AskWell label="The prompt it would send" text={pending.taskPrompt} />
        </>
      }
      detail={followUp ? "Follow-up here" : inThisThread ? "Runs in this thread" : "Automation"}
      error={error}
      kind="proposal"
      label={followUp ? "Follow-up proposal" : "Automation proposal"}
      requestId={String(pending.proposalId)}
      summary={pending.displayName}
    />
  );
}

interface RoutineCardProps {
  readonly busy: boolean;
  readonly decide: (decision: "confirm" | "decline") => Promise<void>;
  readonly error: string | undefined;
  readonly className?: string;
}

/**
 * The agent proposing to wait on another thread before resuming here, starting
 * a new thread, or running an existing routine once more. Always waits for the
 * person's click regardless of access level.
 */
function RoutineFinishWaitCard(
  props: RoutineCardProps & { readonly proposal: RoutineFinishWaitProposal },
) {
  const { proposal, busy, decide } = props;
  const watchedRef = `thread ${String(proposal.targetThreadId).slice(0, 8)}${
    proposal.targetMemberId === undefined ? "" : " on another computer"
  }`;
  const conditionText = threadWaitPhrase(proposal.condition);
  const kindLabel =
    proposal.action === "same-thread"
      ? `Follow up when the thread ${conditionText}`
      : proposal.action === "run-routine"
        ? `Run automation when the thread ${conditionText}`
        : `Start a new thread when the watched thread ${conditionText}`;
  const effectText =
    proposal.action === "same-thread"
      ? proposal.mode === THREAD_ROUTE.text
        ? "It sends this prompt as a new turn in this thread."
        : "It sends this prompt as a new turn in this thread, at this thread's level when it runs."
      : proposal.action === "run-routine"
        ? "It runs that automation once more, at the level it already has."
        : "It starts a new thread in this Project with this prompt, asking first.";
  return (
    <OctantApprovalCard
      actions={
        <>
          <AskAnswer
            aria-label={`Dismiss ${proposal.displayName}`}
            disabled={busy}
            onClick={() => void decide("decline")}
            tone="way-out"
          >
            Dismiss
          </AskAnswer>
          <AskAnswer disabled={busy} onClick={() => void decide("confirm")} tone="proceed">
            Wait for thread
          </AskAnswer>
        </>
      }
      {...(props.className === undefined ? {} : { className: props.className })}
      context={
        <>
          <p className="oct-row-detail">{`Once, when ${watchedRef} ${conditionText}. ${effectText}`}</p>
          {proposal.taskPrompt === undefined ? null : (
            <AskWell label="The prompt it would send" text={proposal.taskPrompt} />
          )}
        </>
      }
      detail={kindLabel}
      error={props.error}
      kind="proposal"
      label="Follow-up proposal for another thread"
      requestId={String(proposal.proposalId)}
      summary={proposal.displayName}
    />
  );
}

/**
 * The agent asking to pause or archive a routine. Archiving a follow-up is
 * what the thread calls cancelling it, so the card says so.
 */
function RoutineChangeCard(props: RoutineCardProps & { readonly request: RoutineChangeRequest }) {
  const { request, busy, decide } = props;
  const followUp = request.targetPolicy === "same-thread";
  const action =
    request.change === "pause"
      ? "Pause automation"
      : followUp
        ? "Cancel follow-up"
        : "Archive automation";
  const summary =
    request.change === "pause"
      ? "It stops until you resume it in Automations."
      : followUp
        ? "Its scheduled turn will not be sent."
        : "It stops for good. Its run history stays in Automations.";
  return (
    <OctantApprovalCard
      actions={
        <>
          <AskAnswer
            aria-label={`Keep ${request.displayName}`}
            disabled={busy}
            onClick={() => void decide("decline")}
            tone="way-out"
          >
            Keep
          </AskAnswer>
          <AskAnswer disabled={busy} onClick={() => void decide("confirm")} tone="proceed">
            {action}
          </AskAnswer>
        </>
      }
      {...(props.className === undefined ? {} : { className: props.className })}
      context={
        request.reason === undefined ? undefined : (
          <AskWell label="Why the agent asks" text={request.reason} />
        )
      }
      detail={summary}
      error={props.error}
      kind="proposal"
      label={`${action} request`}
      requestId={String(request.proposalId)}
      summary={request.displayName}
    />
  );
}
