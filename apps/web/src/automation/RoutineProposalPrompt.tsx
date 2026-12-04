import type { AutomationClient } from "@octant/client-runtime";
import type {
  RoutineAgentRequest,
  RoutineChangeRequest,
  RoutineFinishWaitProposal,
} from "@octant/contracts/automation";
import { useCallback, useEffect, useState } from "react";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { samePollingData } from "../polling/samePollingData";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { X } from "../ui/icons";
import "../followUps/follow-up-suggestions.css";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import {
  automationMissedRunPolicyLabel,
  automationModeLabel,
  formatAutomationInstant,
} from "./automationCenterModel";
import { routineScheduleLabel } from "./routinePresentation";

const ACTIVE_PROPOSAL_POLL_MS = 500;
const IDLE_PROPOSAL_POLL_MS = 5_000;

/**
 * A routine this thread's agent proposed, waiting on the host for the person,
 * as a suggestion chip at the foot of the thread like the reply's suggested
 * tasks. It says exactly what would run and when; nothing exists until its one
 * click, which the host performs as this window. Dismissing it declines, so
 * the agent hears no and nothing is created. A request to pause or archive a
 * routine this thread started shows the same way and changes nothing until
 * its one click, which pauses or archives it as this window. The host lists
 * only this window's requests; the open thread's are shown, oldest first.
 */
export function RoutineProposalPrompt(props: {
  readonly client: AutomationClient | undefined;
  readonly threadId: string | undefined;
  /** A running turn is polled often, because its call is waiting on the answer. */
  readonly turnActive: boolean;
  readonly className?: string;
}) {
  const { client, threadId, turnActive } = props;
  const [proposals, setProposals] = useState<ReadonlyArray<RoutineAgentRequest>>([]);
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

  const note =
    message === undefined ? null : (
      <OctantAlert className="follow-up-cards__error" tone="danger">
        {message}
      </OctantAlert>
    );
  // With the card gone the failure still says why where the card was.
  if (pending === undefined) {
    if (note === null) return null;
    return (
      <section
        aria-label="Asked by the agent"
        className={`follow-up-cards ${props.className ?? ""}`}
      >
        {note}
      </section>
    );
  }

  async function decide(decision: "confirm" | "decline") {
    if (pending === undefined || client === undefined || busy) return;
    setBusy(true);
    setMessage(undefined);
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
        // above the still-answerable card, as on the phone. A proposal the
        // host did consume leaves the list on the next refresh; the note
        // stays where the card was.
        setMessage(outcome.message);
      } else {
        // A recorded answer takes the proposal off the host's list; the
        // agent's tool result says what happened, and a created routine
        // appears in this thread's Environment.
        setProposals((current) =>
          current.filter((proposal) => proposal.proposalId !== pending.proposalId),
        );
      }
    } catch {
      setMessage("Your answer could not be sent. The proposal is still waiting; try again.");
    } finally {
      setBusy(false);
    }
  }

  if ("kind" in pending) {
    if (pending.kind === "routine-finish-wait-proposal") {
      return (
        <section
          aria-label="Suggested by the agent"
          className={`follow-up-cards ${props.className ?? ""}`}
        >
          <RoutineFinishWaitCard busy={busy} decide={decide} proposal={pending} />
          {note}
        </section>
      );
    }
    return (
      <section
        aria-label="Asked by the agent"
        className={`follow-up-cards ${props.className ?? ""}`}
      >
        <RoutineChangeCard busy={busy} decide={decide} request={pending} />
        {note}
      </section>
    );
  }
  const followUp = pending.targetPolicy === "same-thread";
  const schedule =
    pending.trigger.kind === "weekly-local"
      ? `${routineScheduleLabel(pending.trigger)} (${pending.trigger.timeZone})`
      : routineScheduleLabel(pending.trigger);
  const label = followUp ? "Follow-up proposal" : "Automation proposal";
  return (
    <section
      aria-label="Suggested by the agent"
      className={`follow-up-cards ${props.className ?? ""}`}
    >
      <article aria-label={label} className="follow-up-card">
        <div className="follow-up-card__head">
          <span className="follow-up-card__kind">
            {followUp ? "Follow-up here · suggested" : "Automation · suggested"}
          </span>
          <OctantIconButton
            disabled={busy}
            label={`Dismiss ${pending.displayName}`}
            onClick={() => void decide("decline")}
            size="icon-xs"
            type="button"
          >
            <X aria-hidden="true" size={12} />
          </OctantIconButton>
        </div>
        <p className="follow-up-card__title">{pending.displayName}</p>
        <p className="follow-up-card__summary">
          {followUp
            ? pending.mode === "chat"
              ? // A Chat thread has nothing to change, so there is nothing to ask before.
                `Once, ${formatAutomationInstant(pending.firstRunAt)}. It sends this prompt as a new turn in this thread, and is skipped if the thread is busy or archived by then.`
              : `Once, ${formatAutomationInstant(pending.firstRunAt)}. It sends this prompt as a new turn in this thread, asks before it changes anything, and is skipped if the thread is busy, done, or archived by then.`
            : `${schedule} · First run ${formatAutomationInstant(pending.firstRunAt)} · ${automationMissedRunPolicyLabel(pending.missedRunPolicy)}. Each run starts a new ${automationModeLabel(pending.mode)} thread in this Project with this prompt, and asks before it changes anything.`}
        </p>
        <p className="follow-up-card__prompt">{pending.taskPrompt}</p>
        <div className="follow-up-card__actions">
          <OctantButton
            disabled={busy}
            onClick={() => void decide("confirm")}
            size="xs"
            type="button"
          >
            {followUp ? "Schedule follow-up" : "Create automation"}
          </OctantButton>
        </div>
      </article>
      {note}
    </section>
  );
}

/**
 * The agent proposing to wait on another thread before resuming here, starting
 * a new thread, or running an existing routine once more. Always waits for the
 * person's click regardless of access level.
 */
function RoutineFinishWaitCard(props: {
  readonly proposal: RoutineFinishWaitProposal;
  readonly busy: boolean;
  readonly decide: (decision: "confirm" | "decline") => Promise<void>;
}) {
  const { proposal, busy, decide } = props;
  const watchedRef = `thread ${String(proposal.targetThreadId).slice(0, 8)}${
    proposal.targetMemberId === undefined ? "" : " on another computer"
  }`;
  const conditionText = proposal.condition === "done" ? "is marked done" : "finishes its turn";
  const kindLabel =
    proposal.action === "same-thread"
      ? "Follow-up when thread finishes · suggested"
      : proposal.action === "run-routine"
        ? "Run automation when thread finishes · suggested"
        : "New thread when thread finishes · suggested";
  const effectText =
    proposal.action === "same-thread"
      ? proposal.mode === "chat"
        ? "It sends this prompt as a new turn in this thread."
        : "It sends this prompt as a new turn in this thread, and asks before it changes anything."
      : proposal.action === "run-routine"
        ? "It runs that automation once more, asking before it changes anything."
        : `It starts a new ${automationModeLabel(proposal.mode)} thread in this Project with this prompt, and asks before it changes anything.`;
  return (
    <article aria-label="Thread-finish follow-up proposal" className="follow-up-card">
      <div className="follow-up-card__head">
        <span className="follow-up-card__kind">{kindLabel}</span>
        <OctantIconButton
          disabled={busy}
          label={`Dismiss ${proposal.displayName}`}
          onClick={() => void decide("decline")}
          size="icon-xs"
          type="button"
        >
          <X aria-hidden="true" size={12} />
        </OctantIconButton>
      </div>
      <p className="follow-up-card__title">{proposal.displayName}</p>
      <p className="follow-up-card__summary">
        {`Once, when ${watchedRef} ${conditionText}. ${effectText}`}
      </p>
      {proposal.taskPrompt === undefined ? null : (
        <p className="follow-up-card__prompt">{proposal.taskPrompt}</p>
      )}
      <div className="follow-up-card__actions">
        <OctantButton
          disabled={busy}
          onClick={() => void decide("confirm")}
          size="xs"
          type="button"
        >
          {proposal.action === "run-routine" ? "Arm wait" : "Arm follow-up"}
        </OctantButton>
      </div>
    </article>
  );
}

/**
 * The agent asking to pause or archive a routine. Archiving a follow-up is
 * what the thread calls cancelling it, so the card says so.
 */
function RoutineChangeCard(props: {
  readonly request: RoutineChangeRequest;
  readonly busy: boolean;
  readonly decide: (decision: "confirm" | "decline") => Promise<void>;
}) {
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
    <article aria-label={`${action} request`} className="follow-up-card">
      <div className="follow-up-card__head">
        <span className="follow-up-card__kind">{action} · asked by the agent</span>
        <OctantIconButton
          disabled={busy}
          label={`Keep ${request.displayName}`}
          onClick={() => void decide("decline")}
          size="icon-xs"
          type="button"
        >
          <X aria-hidden="true" size={12} />
        </OctantIconButton>
      </div>
      <p className="follow-up-card__title">{request.displayName}</p>
      <p className="follow-up-card__summary">{summary}</p>
      {request.reason === undefined ? null : (
        <p className="follow-up-card__prompt">{request.reason}</p>
      )}
      <div className="follow-up-card__actions">
        <OctantButton
          disabled={busy}
          onClick={() => void decide("confirm")}
          size="xs"
          type="button"
        >
          {action}
        </OctantButton>
      </div>
    </article>
  );
}
