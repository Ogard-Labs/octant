import type { WaitingAsk } from "@octant/contracts/pending-requests";
import { ASK_PRESENTATION } from "@octant/theme/status-presentation";
import { CirclePause } from "../ui/icons";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAgentThreadName } from "../agentAccess/agentThreadAttribution";
import { elapsedLabel } from "../lib/relativeTime";
import { threadIcons } from "./threadIcons";
import { AskAnswer, onFirstPress, preventPermissionEnter } from "../ui/base/AskAnswer";
import { OctantButton } from "../ui/base/OctantButton";
import type { PendingRequestAnswerResult, WaitingAskAnswer } from "./pendingRequests";
import { NO_LONGER_WAITING, PendingRequestSlot } from "./PendingRequestSlot";
import { fitsWaitingLine, WaitingLine } from "./WaitingLine";
import "./pendingRequestRow.css";

export interface WaitingAskRowProps {
  readonly ask: WaitingAsk;
  /** The clock the wait is read against; the shell advances it once a minute. */
  readonly now: number;
  readonly projectName?: string | undefined;
  /**
   * Delivers the answer through the ask's own route. Absent when this surface
   * holds no client for the ask's kind: the row then only opens the thread.
   */
  readonly onAnswer?:
    | ((ask: WaitingAsk, answer: WaitingAskAnswer) => Promise<PendingRequestAnswerResult>)
    | undefined;
  /** Opens the ask's thread, where its own card shows and answers all of it. */
  readonly onOpenThread: (ask: WaitingAsk) => void;
  /** Drawn as one row of Home or of the Inbox, as a waiting request's row is there. */
  readonly presentation?: "slot" | "inbox";
  /** The row stands beside this thread, so its title is not repeated. */
  readonly inThread?: boolean;
  /** What a slot draws as the thread's mark: its Project's, on Home. */
  readonly slotMark?: ReactNode;
  /** The host no longer lists this ask; a slot keeps the row and offers no answer. */
  readonly settled?: boolean;
}

export const OFFER_RESTART_NOTICE = "A waiting offer ended when Octant restarted.";

/**
 * The words of the two plain answers, as each ask's own card names them, and
 * what a slot's line says once one is given here.
 */
const ANSWER_LABELS: Readonly<
  Partial<
    Record<
      WaitingAsk["kind"],
      {
        readonly approve: string;
        readonly decline: string;
        readonly approved: string;
        readonly declined: string;
      }
    >
  >
> = {
  "tool-approval": {
    approve: "Allow once",
    decline: "Deny",
    approved: "Allowed here",
    declined: "Denied here",
  },
  "memory-proposal": {
    approve: "Confirm",
    decline: "Decline",
    approved: "Confirmed here",
    declined: "Declined here",
  },
};

/**
 * One ask a thread's agent raised outside its provider's approvals: an MCP
 * tool call, a Project memory or routine proposal, a service offer, a Browser
 * approval or sign-in. The row names the thread and how long it has waited and
 * says what is asked. It offers the two plain answers only when the host says
 * the row carries the whole ask (`inPlace`) and this surface holds the ask's
 * own client; otherwise it opens the thread, whose card decides it. The row
 * carries no authority: the ask's own route checks who may answer.
 */
export function WaitingAskRow(props: WaitingAskRowProps) {
  const { ask } = props;
  const agentName = useAgentThreadName(ask.threadId);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [answered, setAnswered] = useState<WaitingAskAnswer | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const labels = ask.inPlace === true ? ANSWER_LABELS[ask.kind] : undefined;
  const onAnswer = props.onAnswer;
  const answerable = labels !== undefined && onAnswer !== undefined;

  async function answer(choice: WaitingAskAnswer) {
    if (busy || onAnswer === undefined) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const result = await onAnswer(ask, choice);
      if (!mounted.current) return;
      // An answered row stays disabled until the next read takes it away, so a
      // second click cannot answer it twice.
      if (result.status === "answered") {
        setAnswered(choice);
        return;
      }
      setBusy(false);
      setNotice(result.message);
    } catch {
      if (!mounted.current) return;
      setBusy(false);
      setNotice("Could not send that answer. Try again.");
    }
  }

  const threadLabel =
    agentName === undefined ? ask.threadTitle : `${agentName} · ${ask.threadTitle}`;
  const ThreadIcon = threadIcons[ask.mode];
  const groupLabel =
    ask.kind === "tool-approval" || ask.kind === "browser-approval"
      ? `${threadLabel} needs your approval`
      : `${threadLabel} is waiting for you`;
  if (props.presentation === "slot") {
    const settledLine =
      answered !== undefined && labels !== undefined
        ? answered === "approve"
          ? labels.approved
          : labels.declined
        : props.settled === true
          ? NO_LONGER_WAITING
          : undefined;
    return (
      <PendingRequestSlot
        answers={
          props.settled === true
            ? []
            : answerable
              ? [
                  { words: labels.decline, tone: "way-out", select: () => void answer("decline") },
                  { words: labels.approve, tone: "proceed", select: () => void answer("approve") },
                ]
              : [{ words: "Answer…", tone: "way-out", select: () => props.onOpenThread(ask) }]
        }
        busy={busy}
        kind={ask.kind}
        label={groupLabel}
        line={
          notice ??
          settledLine ??
          [props.projectName, ask.text].filter((part) => part !== undefined).join(" · ")
        }
        lineIsStatus={notice !== undefined || settledLine !== undefined}
        mark={
          props.slotMark ?? (
            <ThreadIcon aria-hidden="true" className="pending-request__mark" size={16} />
          )
        }
        onOpenThread={() => props.onOpenThread(ask)}
        title={threadLabel}
      />
    );
  }
  if (props.presentation === "inbox") {
    // The ask's own detail (a call's input, the words a memory would hold) is
    // part of what is answered: whole in the line, or whole under it.
    const inLine = fitsWaitingLine(ask.detail) ? ask.detail : undefined;
    const call = ask.kind === "tool-approval";
    return (
      <div aria-label={groupLabel} className="pending-request" data-kind={ask.kind} role="group">
        <WaitingLine
          answers={
            answerable ? (
              <>
                <AskAnswer disabled={busy} onClick={() => void answer("decline")} tone="way-out">
                  {labels.decline}
                </AskAnswer>
                <AskAnswer
                  disabled={busy}
                  grantsAccess={call}
                  onClick={() => void answer("approve")}
                  tone="proceed"
                >
                  {labels.approve}
                </AskAnswer>
              </>
            ) : (
              <AskAnswer movesStep onClick={() => props.onOpenThread(ask)} tone="quiet">
                Answer…
              </AskAnswer>
            )
          }
          command={call ? inLine : undefined}
          line={call || inLine === undefined ? ask.text : `${ask.text} · ${inLine}`}
          now={props.now}
          onOpen={() => props.onOpenThread(ask)}
          projectId={ask.projectId === undefined ? undefined : String(ask.projectId)}
          projectName={props.projectName}
          since={ask.requestedAt}
          state={
            call || ask.kind === "browser-approval"
              ? ASK_PRESENTATION.approval
              : ASK_PRESENTATION["user-input"]
          }
          tags={agentName === undefined ? null : <span className="oct-meta">{agentName}</span>}
          title={ask.threadTitle}
        />
        {ask.detail === undefined || inLine !== undefined ? null : (
          <p className="oct-meta pending-request__ask-detail">{ask.detail}</p>
        )}
        {notice === undefined ? null : (
          <p className="oct-meta pending-request__notice" role="status">
            {notice}
          </p>
        )}
      </div>
    );
  }
  return (
    <div
      aria-label={groupLabel}
      className="pending-request"
      data-embedded="false"
      data-kind={ask.kind}
      role="group"
    >
      <div className="pending-request__head">
        {props.inThread === true ? null : (
          <>
            <ThreadIcon aria-hidden="true" className="pending-request__mark" size={16} />
            <OctantButton
              className="oct-row-label pending-request__title window-no-drag"
              onClick={() => props.onOpenThread(ask)}
              title={threadLabel}
              type="button"
              variant="bare"
            >
              {threadLabel}
            </OctantButton>
          </>
        )}
        <span className="oct-meta pending-request__wait">
          <CirclePause aria-hidden="true" size={12} />
          {`Waiting ${elapsedLabel(ask.requestedAt, props.now)}`}
        </span>
      </div>
      {props.projectName === undefined ? null : (
        <span className="oct-meta pending-request__project">{props.projectName}</span>
      )}
      <p className="oct-row-detail pending-request__text" title={ask.text}>
        {ask.text}
      </p>
      {ask.detail === undefined ? null : (
        <p className="oct-meta pending-request__ask-detail">{ask.detail}</p>
      )}
      <div className="pending-request__actions">
        {answerable ? (
          <>
            <OctantButton
              disabled={busy}
              onClick={onFirstPress(() => void answer("decline"))}
              size="sm"
              type="button"
              variant="secondary"
            >
              {labels.decline}
            </OctantButton>
            <OctantButton
              disabled={busy}
              onClick={onFirstPress(() => void answer("approve"))}
              onKeyDown={ask.kind === "tool-approval" ? preventPermissionEnter : undefined}
              size="sm"
              type="button"
            >
              {labels.approve}
            </OctantButton>
          </>
        ) : null}
        <OctantButton
          onClick={() => props.onOpenThread(ask)}
          size="sm"
          type="button"
          variant={answerable ? "ghost" : "secondary"}
        >
          Open thread
        </OctantButton>
      </div>
      {notice === undefined ? null : (
        <p className="oct-meta pending-request__notice" role="status">
          {notice}
        </p>
      )}
    </div>
  );
}
