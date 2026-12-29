import { decodeAgentRunId, type AgentRunParentThreadId } from "@octant/contracts";
import {
  AgentRunClientFailure,
  type AgentRunClient,
  type AgentRunParentSummaryResponse,
} from "@octant/client-runtime/agent-run-client";
import {
  NEEDS_YOU_PRESENTATION,
  type AskPresentationState,
} from "@octant/theme/status-presentation";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ComposerInput } from "../composer/ComposerInput";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { ComposerNoticePill } from "../composer/ComposerNoticePill";
import { ThreadComposer, type ThreadComposerActions } from "../composer/ThreadComposer";
import { relativeTimeLabel } from "../lib/relativeTime";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { AssistantMessageBody } from "../transcript/AssistantMessageBody";
import { TurnActivityRows } from "../transcript/TurnActivityRows";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { StatusMark } from "../ui/StatusMark";
import type { AgentResultReviewRequest } from "../gitHistory/SavedAgentReview";
import { PendingRequests } from "../transcript/PendingRequests";
import { ThreadConnectionLostContext } from "../transcript/ThreadConnectionNotice";
import { AgentRunResults } from "./AgentRunResults";
import {
  agentRunRecoveryLabel,
  agentRunResultHeldLine,
  agentRunWaitTakesResume,
  agentRunWaitingLine,
} from "./agentsCenterModel";
import { ChildRunRequests, type ChildRunInteractionsClient } from "./ChildRunRequests";
import { buildAgentHierarchyModel, isActiveAgentHierarchyStatus } from "./buildAgentHierarchyModel";
import { SubagentStatusIcon, subagentRoleWord, subagentStatusWord } from "./subagentStatus";
import { useSubagentModelName } from "./subagentProviders";
import { subagentTranscript } from "./subagentTranscript";
import { useAgentRunControlCommands } from "./useAgentRunControlCommands";
import { useAgentRunConversation } from "./useAgentRunConversation";
import "./subagent-thread.css";
import { useComposerSendKeys } from "../composer/composerSendKey";

const ACTIVE_REFRESH_MS = 2_000;
const IDLE_REFRESH_MS = 30_000;
/** The longest message a run's steer, follow-up or resume command carries. */
const MAX_MESSAGE_CHARACTERS = 4_096;
const NOTE_DELIVERED = "Steering note delivered.";
/** How long the line that a note was delivered stays. */
const DELIVERED_MS = 4_000;

/**
 * A subagent opened as a thread of its own. It reads like any thread: what it
 * was asked first, then its replies and the tool steps it took, live while it
 * runs, and the composer under them. The header names the thread that started
 * it and leads back there.
 *
 * Typing reaches the subagent through the commands its Agents page already
 * uses, under the same authority: while it runs a message steers it; once it
 * finished, or stopped where it can resume, the message continues it. A
 * subagent the provider runs itself can be read but not steered, and the
 * composer gives way to a line that says so.
 */
export function SubagentThread(props: {
  readonly client: AgentRunClient;
  readonly parentThreadId: AgentRunParentThreadId;
  readonly runId: string;
  /** The tab's own title, shown until the run is read. */
  readonly title: string;
  /** The parent thread's title, for the header's link back. */
  readonly parentTitle?: string | undefined;
  readonly onOpenParent?: (() => void) | undefined;
  /** Opens a result's captured comparison in Review (Code). */
  readonly onReviewChanges?: ((request: AgentResultReviewRequest) => void) | undefined;
  /**
   * Reads and answers the approvals and questions this agent waits on. They
   * are its parent thread's pending requests, so an answer here settles the
   * same card the parent shows.
   */
  readonly requests?: ChildRunInteractionsClient | undefined;
}) {
  const [read, setRead] = useState<AgentRunParentSummaryResponse>();
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMessage, setErrorMessage] = useState<string>();
  const [draft, setDraft] = useState("");
  const sendKeys = useComposerSendKeys();
  const [sending, setSending] = useState(false);
  // How the last steering note goes, on the composer's quiet line.
  const [notice, setNotice] = useState<string>();
  // What the request card above the composer asks for; the header, the held
  // step and the composer's hint say so too.
  const [asks, setAsks] = useState<AskPresentationState>();
  const issuedRead = useRef(0);
  const shownRead = useRef(0);

  const readSummary = useCallback(async () => {
    const mine = ++issuedRead.current;
    try {
      const summary = await props.client.parentSummary(props.parentThreadId);
      if (mine < shownRead.current) return;
      shownRead.current = mine;
      setRead(summary);
      setStatus("ready");
    } catch (error) {
      if (mine < shownRead.current) return;
      setErrorMessage(
        error instanceof AgentRunClientFailure
          ? error.message
          : "This agent is unavailable. Reconnect and try again.",
      );
      setStatus((current) => (current === "ready" ? current : "error"));
    }
  }, [props.client, props.parentThreadId]);

  useEffect(() => {
    void readSummary();
    return () => {
      shownRead.current = ++issuedRead.current;
    };
  }, [readSummary]);

  const entries = useMemo(
    () => (read?.parentThreadId === props.parentThreadId ? read.entries : []),
    [read, props.parentThreadId],
  );
  const row = useMemo(() => {
    const model = buildAgentHierarchyModel({ entries });
    return [...model.working, ...model.finished].find(
      (candidate) => candidate.runId === props.runId,
    );
  }, [entries, props.runId]);
  const active = row !== undefined && isActiveAgentHierarchyStatus(row.lifecycleStatus);
  const model = useSubagentModelName(row?.providerInstanceId, row?.model);

  useEffect(
    () =>
      scheduleVisibleInterval(
        () => void readSummary(),
        active ? ACTIVE_REFRESH_MS : IDLE_REFRESH_MS,
      ),
    [active, readSummary],
  );

  const conversationRunId = useMemo(
    () => (row === undefined ? undefined : decodeAgentRunId(row.runId)),
    [row?.runId],
  );
  // The conversation stream ends with an attempt, and a run that has not
  // started yet answers with a closed snapshot. Each time the run starts
  // running (out of the queue, or again after a Resume, follow-up or Retry
  // under the same id) its conversation is read again so that attempt shows.
  const running = row?.lifecycleStatus === "running";
  const [attempt, setAttempt] = useState(0);
  const wasRunning = useRef(running);
  useEffect(() => {
    if (running && !wasRunning.current) setAttempt((current) => current + 1);
    wasRunning.current = running;
  }, [running]);
  const conversation = useAgentRunConversation(props.client, conversationRunId, String(attempt));
  const items = useMemo(
    () => subagentTranscript(conversation.conversation?.entries ?? []),
    [conversation.conversation],
  );
  const controls = useAgentRunControlCommands(props.client, readSummary);
  const connectionLost = useContext(ThreadConnectionLostContext);
  useEffect(() => {
    if (notice !== NOTE_DELIVERED) return;
    const timer = window.setTimeout(() => setNotice(undefined), DELIVERED_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const ownEntries = useMemo(
    () => entries.filter((entry) => String(entry.runId) === props.runId),
    [entries, props.runId],
  );

  const lineage = (
    <p className="subagent-thread__lineage">
      <span>Agent of</span>
      {props.onOpenParent === undefined ? (
        <span className="subagent-thread__parent">{props.parentTitle ?? "its thread"}</span>
      ) : (
        <OctantButton
          className="subagent-thread__parent-link"
          onClick={props.onOpenParent}
          size="xs"
          type="button"
          variant="ghost"
        >
          {props.parentTitle ?? "Open its thread"}
        </OctantButton>
      )}
    </p>
  );

  if (status === "loading") {
    return <OctantEmpty state="loading" title="Loading agent" />;
  }
  if (row === undefined) {
    return (
      <section aria-label="Agent" className="subagent-thread">
        <header className="subagent-thread__header thread-column">{lineage}</header>
        <OctantEmpty
          eyebrow="Agent"
          message={
            status === "error"
              ? (errorMessage ?? "This agent could not be read.")
              : "This agent is no longer listed for its thread, or this window cannot read it."
          }
          state="warning"
          title={`${props.title} is unavailable`}
        />
      </section>
    );
  }

  const lifecycle = row.lifecycleStatus;
  const managed = row.executionKind === "octant-managed";
  // Only a running session takes a steering note. A waiting run has parked
  // its session (a provider wait or a usage limit ends the turn), so a message
  // resumes it instead, under the host's own eligibility check.
  const canSteer = managed && lifecycle === "running";
  // A run held before it starts (for another subagent, or for room at its
  // provider) has no session yet; Resume would only release the hold and the
  // message would never reach it, so the composer waits until it runs.
  const heldBeforeStart = lifecycle === "waiting" && row.heldBeforeStart === true;
  const why =
    agentRunResultHeldLine(row) ??
    (lifecycle === "waiting"
      ? agentRunWaitingLine(row)
      : lifecycle === "completed"
        ? undefined
        : agentRunRecoveryLabel(row.recoveryReason));
  const canResume =
    managed &&
    (lifecycle === "completed" ||
      (lifecycle === "waiting" && !heldBeforeStart) ||
      (lifecycle === "interrupted" &&
        row.recoveryReason !== "restart-without-resumable-execution"));
  // Retry stays for any run that stopped, as on the Agents page: an
  // interruption before a provider session was saved has nothing to resume.
  const canRetry = managed && (lifecycle === "failed" || lifecycle === "interrupted");
  const canRelease = managed && heldBeforeStart && agentRunWaitTakesResume(row);
  const command = { runId: row.runId, version: row.version };
  const message = draft.trim();
  const facts = [subagentRoleWord(row.role), model, relativeTimeLabel(row.updatedAt)].filter(
    (part): part is string => part !== undefined,
  );

  const send = async () => {
    if (sending || message.length === 0 || message.length > MAX_MESSAGE_CHARACTERS) return;
    setSending(true);
    setErrorMessage(undefined);
    setNotice(canSteer ? "Sending your note. The agent reads it at its next step." : undefined);
    const refusal = canSteer
      ? await controls.steer({ ...command, message })
      : await controls.resume({ ...command, message });
    setSending(false);
    if (refusal !== undefined) {
      setErrorMessage(refusal);
      setNotice(undefined);
      return;
    }
    setDraft("");
    setNotice(canSteer ? NOTE_DELIVERED : undefined);
  };

  const disabledReason =
    canSteer || canResume
      ? undefined
      : heldBeforeStart
        ? "It has not started yet. You can message it once it runs."
        : "This agent cannot take a message now.";
  // A command carries at most this much; the draft stays so it can be shortened.
  const tooLong =
    message.length > MAX_MESSAGE_CHARACTERS
      ? `This message is ${String(message.length - MAX_MESSAGE_CHARACTERS)} characters over the ${String(MAX_MESSAGE_CHARACTERS)} an agent takes. Shorten it to send.`
      : undefined;
  const actions: ThreadComposerActions = canSteer
    ? {
        kind: "send-or-stop",
        sending: true,
        send: {
          ariaLabel: "Send steering note",
          disabled: sending || message.length === 0 || tooLong !== undefined,
          disabledReason: tooLong,
          empty: message.length === 0,
          onSend: () => void send(),
        },
        stop: {
          ariaLabel: "Stop this agent",
          onStop: () => {
            void controls.cancel({ runId: row.runId }).then((refusal) => {
              if (refusal !== undefined) setErrorMessage(refusal);
            });
          },
        },
      }
    : {
        kind: "send",
        send: {
          ariaLabel: canResume ? "Continue this agent" : "Send",
          disabled:
            sending ||
            message.length === 0 ||
            disabledReason !== undefined ||
            tooLong !== undefined,
          disabledReason: disabledReason ?? tooLong,
          onSend: () => void send(),
        },
      };

  const readOnly = row.nativeReadOnly || !managed;
  const notices: ReadonlyArray<ComposerNoticeItem> = [
    ...(errorMessage === undefined
      ? []
      : [
          {
            key: "error",
            tone: "danger" as const,
            text: errorMessage,
            onDismiss: () => setErrorMessage(undefined),
          },
        ]),
    ...(conversation.errorMessage === undefined || !conversation.stalled
      ? []
      : [
          {
            key: "conversation",
            tone: "warning" as const,
            title: "Couldn't read all of its work",
            text: conversation.errorMessage,
          },
        ]),
    ...(tooLong === undefined
      ? []
      : [
          {
            key: "too-long",
            tone: "warning" as const,
            role: "status" as const,
            holdsSend: true as const,
            text: tooLong,
          },
        ]),
    ...(!canRelease || readOnly
      ? []
      : [
          {
            key: "on-hold",
            tone: "neutral" as const,
            role: "status" as const,
            title: "This agent has not started",
            text: "Resume it to let it start.",
            holdsSend: true as const,
            action: (
              <OctantButton
                onClick={() => {
                  void controls.resume(command).then((refusal) => {
                    if (refusal !== undefined) setErrorMessage(refusal);
                  });
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                Resume
              </OctantButton>
            ),
          },
        ]),
    ...(!canRetry || readOnly
      ? []
      : [
          {
            key: "stopped",
            tone: "neutral" as const,
            role: "status" as const,
            title: "This agent stopped",
            text: canResume
              ? "Send a message to continue it, or start it again."
              : "It cannot pick up where it left off.",
            ...(canResume ? {} : { holdsSend: true as const }),
            action: (
              <OctantButton
                onClick={() => {
                  void controls.retry(command).then((refusal) => {
                    if (refusal !== undefined) setErrorMessage(refusal);
                  });
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                Retry
              </OctantButton>
            ),
          },
        ]),
    ...(readOnly
      ? [
          {
            key: "read-only",
            tone: "neutral" as const,
            text: "Runs inside the provider. Octant can read it but not steer it.",
          },
        ]
      : []),
  ];
  // Its stream is read again by itself, so that is the quiet line, not a pill.
  const passing =
    conversation.reconnecting && !conversation.stalled
      ? "Reconnecting. Showing what it reported so far."
      : notice;

  return (
    <section aria-label="Agent" className="subagent-thread">
      <header className="subagent-thread__header thread-column">
        {lineage}
        <h1 className="subagent-thread__title">{row.task}</h1>
        <p className="subagent-thread__status">
          {asks === undefined ? (
            <SubagentStatusIcon lifecycleStatus={lifecycle} />
          ) : (
            <StatusMark state={NEEDS_YOU_PRESENTATION[asks]} />
          )}
          <span className="subagent-thread__state">
            {asks === undefined
              ? subagentStatusWord(lifecycle)
              : NEEDS_YOU_PRESENTATION[asks].label}
          </span>
          {facts.length === 0 ? null : <span>· {facts.join(" · ")}</span>}
        </p>
        {why === undefined || asks !== undefined ? null : (
          <p className="subagent-thread__note">{why}</p>
        )}
      </header>
      <div
        aria-busy={conversation.loading}
        aria-label="Agent conversation"
        className="subagent-thread__transcript transcript-scroll"
        role="log"
      >
        <ol className="subagent-thread__turns thread-column">
          <li>
            <article aria-label="The brief it was given" className="turn-user">
              <div className="bubble">
                <p>{row.task}</p>
              </div>
            </article>
          </li>
          {items.map((item, index) => (
            <li key={item.key}>
              {item.kind === "message" ? (
                <article aria-label={item.label} className="turn-user">
                  <div className="bubble">
                    <p>{item.text}</p>
                  </div>
                </article>
              ) : item.kind === "reply" ? (
                <article aria-label="Agent reply" className="turn-agent">
                  <AssistantMessageBody
                    body={item.text}
                    streaming={active && index === items.length - 1}
                  />
                </article>
              ) : item.kind === "activity" ? (
                <TurnActivityRows
                  activity={{ rows: item.rows, reasoning: "" }}
                  running={active && index === items.length - 1}
                  settled={!active}
                  heldOn={asks}
                />
              ) : (
                <p className="subagent-thread__note">{item.text}</p>
              )}
            </li>
          ))}
          {conversation.conversation?.truncated === true ? (
            <li>
              <p className="subagent-thread__note">
                Earlier steps were not kept; this shows the most recent part of its work.
              </p>
            </li>
          ) : null}
          {row.resultPackets === undefined || row.resultPackets.length === 0 ? null : (
            <li>
              <AgentRunResults
                packets={row.resultPackets}
                shown={{
                  reason: why,
                  reply: items.findLast((item) => item.kind === "reply")?.text,
                }}
                truncated={row.resultsTruncated === true}
                {...(props.onReviewChanges === undefined
                  ? {}
                  : { onReviewChanges: props.onReviewChanges })}
              />
            </li>
          )}
        </ol>
      </div>
      {props.requests === undefined || !active ? null : (
        <PendingRequests>
          <ChildRunRequests
            client={props.requests}
            disconnected={connectionLost || conversation.reconnecting}
            entries={ownEntries}
            onAsksChange={setAsks}
            threadId={String(props.parentThreadId)}
          />
        </PendingRequests>
      )}
      {readOnly ? (
        <ComposerNoticePill
          alone
          idPrefix="subagent"
          notices={
            passing === undefined
              ? notices
              : [...notices, { key: "passing", tone: "neutral", transient: true, text: passing }]
          }
        />
      ) : (
        <ThreadComposer
          ariaLabel="Message this agent"
          className="thread-composer thread-column"
          input={
            <ComposerInput
              aria-label={canSteer ? "Steering note" : "Message to continue it"}
              className="composer-input"
              disabled={sending || disabledReason !== undefined}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (sendKeys.intentOf(event, draft) !== undefined) {
                  event.preventDefault();
                  void send();
                }
              }}
              placeholder={
                canSteer
                  ? asks === undefined
                    ? "Steer it while it works"
                    : "Answer above, or reply"
                  : canResume
                    ? "Ask it to continue"
                    : heldBeforeStart
                      ? "You can message it once it starts"
                      : "It cannot take a message now"
              }
              value={draft}
            />
          }
          notices={notices}
          {...(passing === undefined ? {} : { progress: { text: passing } })}
          row={{ actions }}
        />
      )}
    </section>
  );
}
