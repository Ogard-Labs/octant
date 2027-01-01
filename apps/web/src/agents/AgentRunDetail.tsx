import {
  DEFAULT_AGENT_RUN_WORKING_TIME_MINUTES,
  type AgentRunConversationEntry,
  type AgentRunConversationResponse,
} from "@octant/contracts";
import {
  agentRunRecoveryLabel,
  agentRunResultHeldLine,
  agentRunWaitingLine,
  agentRunWaitTakesResume,
  agentRunWaitsOnPerson,
} from "./agentsCenterModel";
import { ArrowLeft } from "../ui/icons";
import { useId, useState } from "react";
import { relativeTimeLabel } from "../lib/relativeTime";
import { Markdown } from "../markdown/Markdown";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { AgentRunResults, ResultDisclosure } from "./AgentRunResults";
import { useSubagentModelName } from "./subagentProviders";
import type { AgentResultReviewRequest } from "../gitHistory/SavedAgentReview";
import { FollowUpControl } from "./FollowUpControl";
import type { AgentHierarchyRow } from "./buildAgentHierarchyModel";
import {
  SubagentStatusIcon,
  subagentPhase,
  subagentRoleWord,
  subagentStatusWord,
} from "./subagentStatus";
import { LIVE_CONVERSATION_RECONNECTING } from "./useAgentRunConversation";
import "./agent-hierarchy.css";

type RunCommand = (input: { runId: string; version: number }) => void;

/**
 * One subagent's own page inside the Agents tool: what it was asked, what it
 * said, and what can still be done with it.
 *
 * The conversation reads like a small transcript — the task as the brief it
 * was handed, then each reply — because that is what the person opened it
 * for. Its controls stay pinned under it, one bar, so the reply is never
 * pushed out of view by buttons.
 */
export function AgentRunDetail(props: {
  readonly row: AgentHierarchyRow;
  readonly onBack: () => void;
  readonly onReviewChanges?: (request: AgentResultReviewRequest) => void;
  readonly conversation?: AgentRunConversationResponse;
  readonly conversationLoading?: boolean;
  readonly conversationReconnecting?: boolean;
  readonly conversationError?: string;
  readonly onAcknowledge?: RunCommand;
  readonly onCancel?: (input: { runId: string }) => void;
  readonly onSteer?: (input: { runId: string; version: number; message: string }) => void;
  /** What the page says about a steering note in flight or delivered; a refusal's reason goes through the page's alert. */
  readonly steerNotice?: string;
  readonly onRetry?: RunCommand;
  readonly onResume?: RunCommand;
  readonly onFollowUp?: (input: {
    readonly runId: string;
    readonly version: number;
    readonly message: string;
  }) => Promise<string | undefined>;
  /** Arms or withdraws the opt-in to resume a usage-limited run at reset. */
  readonly onUsageResume?: (input: {
    runId: string;
    version: number;
    action: "schedule" | "cancel";
  }) => void;
}) {
  const row = props.row;
  const followUp = props.onFollowUp;
  const status = row.lifecycleStatus;
  const command = { runId: row.runId, version: row.version };
  const managed = row.executionKind === "octant-managed";
  // A run held before it starts has no session: a note would reach nobody.
  const held = status === "waiting" && row.heldBeforeStart === true;
  const canSteer = managed && (status === "running" || (status === "waiting" && !held));
  const canRetry = managed && (status === "failed" || status === "interrupted");
  const canResume =
    managed &&
    (agentRunWaitTakesResume(row) ||
      (status === "interrupted" && row.recoveryReason !== "restart-without-resumable-execution"));
  const usageResumeScheduled = managed && row.usageResume?.status === "scheduled";
  const canArmUsageResume =
    managed &&
    status === "waiting" &&
    row.usageLimit?.resetsAt !== undefined &&
    !usageResumeScheduled;
  const active = row.bucket === "active";
  const recordedTime = (row.resultPackets ?? []).flatMap((packet) =>
    packet.workingTime === undefined ? [] : [packet.workingTime],
  );
  const latestTime = recordedTime.at(-1);
  const recordedTotalMs = recordedTime.reduce((sum, item) => sum + item.totalActiveMs, 0);
  const recordedAttempts = recordedTime.reduce((sum, item) => sum + item.attempts, 0);
  const model = useSubagentModelName(row.providerInstanceId, row.model);
  // One sentence says why it waits or stopped; the results below do not repeat it.
  const reason =
    status === "waiting" ? agentRunWaitingLine(row) : agentRunRecoveryLabel(row.recoveryReason);
  const undelivered =
    agentRunResultHeldLine(row) ??
    (row.resultDeliveryOutcome === "failed"
      ? "Its result could not be added to the thread. You can read it here."
      : undefined);
  // A long task is cut as the title and read in full as the brief below it.
  const briefSaysMore = row.task.includes("\n") || row.task.length > 160;
  const route =
    row.routeLabel !== undefined && row.routeLabel !== row.model ? row.routeLabel : undefined;
  const facts = [
    subagentRoleWord(row.role),
    model,
    row.effort,
    relativeTimeLabel(row.updatedAt),
  ].filter((part): part is string => part !== undefined);

  return (
    <section aria-label="Agent" className="agent-run-detail">
      <div className="agent-run-detail__nav">
        <OctantButton
          aria-label="Back to agents"
          onClick={props.onBack}
          size="xs"
          type="button"
          variant="ghost"
        >
          <ArrowLeft aria-hidden="true" size={16} />
          Agents
        </OctantButton>
      </div>

      <header className="agent-run-detail__header">
        <h2 className="agent-run-detail__title" data-cut={briefSaysMore ? "true" : undefined}>
          {row.task}
        </h2>
        <p className="agent-run-detail__status">
          <SubagentStatusIcon asksPerson={agentRunWaitsOnPerson(row)} lifecycleStatus={status} />
          <span className="agent-run-detail__state">{subagentStatusWord(status)}</span>
          <span>· {facts.join(" · ")}</span>
        </p>
        {row.runsAfter.length === 0 ? null : (
          <p className="agent-run-detail__fact">
            Runs after {row.runsAfter.map((run) => run.task).join(", ")}
          </p>
        )}
        {reason === undefined ? null : <p className="agent-run-detail__reason">{reason}</p>}
        {undelivered === undefined ? null : (
          <p className="agent-run-detail__reason">{undelivered}</p>
        )}
        {status === "waiting" && row.usageLimit !== undefined ? (
          <p className="agent-run-detail__fact">{usageLimitFact(row)}</p>
        ) : null}
        {row.usageResume === undefined || row.usageResume.status === "scheduled" ? null : (
          <p className="agent-run-detail__fact">{usageResumeFact(row.usageResume)}</p>
        )}
        {row.nativeReadOnly ? (
          <p className="agent-run-detail__fact">
            Runs inside the provider. Octant can read it but not steer it.
          </p>
        ) : null}
        {!managed && route === undefined && row.routeReason === undefined ? null : (
          <ResultDisclosure label="Details">
            {route === undefined ? null : <p className="agent-run-detail__fact">Route: {route}</p>}
            {row.routeReason === undefined ? null : (
              <p className="agent-run-detail__fact">{row.routeReason}</p>
            )}
            {!canRetry && !canResume ? null : (
              <p className="agent-run-detail__fact">
                {canRetry && canResume
                  ? "Retry and Resume start"
                  : canRetry
                    ? "Retry starts"
                    : "Resume starts"}{" "}
                a fresh working-time window using Agents settings (
                {DEFAULT_AGENT_RUN_WORKING_TIME_MINUTES} minutes by default). Waiting for your input
                does not count. Project and thread ceilings still apply.
              </p>
            )}
            {!managed ? null : latestTime === undefined ? (
              <p className="agent-run-detail__fact">Working time not recorded yet.</p>
            ) : (
              <p className="agent-run-detail__fact">
                Latest recorded attempt: {Math.round(latestTime.activeMs / 1000)} seconds active
                {latestTime.limitMs === undefined
                  ? ", with no time limit"
                  : ` of ${latestTime.limitMs / 60_000} minutes`}
                . Recorded total: {Math.round(recordedTotalMs / 1000)} seconds across{" "}
                {recordedAttempts} {recordedAttempts === 1 ? "attempt" : "attempts"}. Earlier or
                lost attempts may be unavailable; this is not wall time.
              </p>
            )}
          </ResultDisclosure>
        )}
      </header>

      <div aria-label="Agent conversation" className="agent-run-detail__transcript" role="log">
        {briefSaysMore ? (
          <div className="agent-run-detail__brief">
            <span className="agent-run-detail__label">Brief</span>
            <p>{row.task}</p>
          </div>
        ) : null}
        {props.conversation?.inputManifest === undefined ? null : (
          <div className="agent-run-detail__brief" aria-label="Original inputs">
            <span className="agent-run-detail__label">Original inputs</span>
            <p>Inputs picked for this agent, apart from its brief and report.</p>
            {props.conversation.inputManifest.sourceMetadataUnavailable === true ? (
              <p>
                Some original input details were unavailable and explicitly omitted; their names and
                number are unknown.
              </p>
            ) : null}
            {props.conversation.inputManifest.omittedUnlistedInputs === undefined ? null : (
              <p>
                {props.conversation.inputManifest.omittedUnlistedInputs} additional original inputs
                were explicitly omitted without retaining their individual details.
              </p>
            )}
            <ul className="agent-run-detail__inputs">
              {props.conversation.inputManifest.items.map((item) => (
                <li
                  key={`${item.input.source.mode}:${item.input.source.threadId}:${item.input.source.attachmentId}`}
                >
                  {item.input.displayName} · {item.input.mediaType} ·{" "}
                  {item.input.byteLength.toLocaleString()} bytes ·{" "}
                  {item.status === "included"
                    ? "Included"
                    : `Omitted: ${item.reason === "person-excluded" ? "text-only choice" : item.reason}`}
                </li>
              ))}
            </ul>
          </div>
        )}
        <AgentRunReply
          active={active}
          row={row}
          {...(props.conversation === undefined ? {} : { conversation: props.conversation })}
          loading={props.conversationLoading === true}
          reconnecting={props.conversationReconnecting === true}
          {...(props.conversationError === undefined
            ? {}
            : { errorMessage: props.conversationError })}
        />
        <AgentRunResults
          packets={row.resultPackets}
          shown={{ reason, reply: shownReply(row, props.conversation) }}
          truncated={row.resultsTruncated === true}
          {...(props.onReviewChanges === undefined
            ? {}
            : { onReviewChanges: props.onReviewChanges })}
        />
      </div>

      {props.steerNotice === undefined ? null : (
        <p className="agent-run-detail__note" role="status">
          {props.steerNotice}
        </p>
      )}
      <div aria-label="Agent actions" className="agent-run-detail__actions" role="group">
        {row.needsAcknowledgement ? (
          <OctantButton onClick={() => props.onAcknowledge?.(command)} size="sm" type="button">
            Mark reviewed
          </OctantButton>
        ) : null}
        {canSteer ? (
          <SteerControl
            task={row.task}
            onSteer={(message) => props.onSteer?.({ ...command, message })}
          />
        ) : null}
        {canRetry ? (
          <OctantButton
            onClick={() => props.onRetry?.(command)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Retry
          </OctantButton>
        ) : null}
        {status === "completed" &&
        row.executionKind === "octant-managed" &&
        followUp !== undefined ? (
          <FollowUpControl
            key={row.runId}
            onFollowUp={(message) => followUp({ ...command, message })}
          />
        ) : null}
        {canResume ? (
          <OctantButton
            onClick={() => props.onResume?.(command)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Resume
          </OctantButton>
        ) : null}
        {usageResumeScheduled ? (
          <OctantButton
            aria-label="Stop the scheduled resume"
            onClick={() => props.onUsageResume?.({ ...command, action: "cancel" })}
            size="sm"
            type="button"
            variant="secondary"
          >
            Stop scheduled resume
          </OctantButton>
        ) : canArmUsageResume ? (
          <OctantButton
            aria-label="Resume this agent when the provider limit resets"
            onClick={() => props.onUsageResume?.({ ...command, action: "schedule" })}
            size="sm"
            type="button"
            variant="secondary"
          >
            Resume at reset
          </OctantButton>
        ) : null}
        {active && managed ? (
          <OctantButton
            aria-label="Cancel this agent"
            onClick={() => props.onCancel?.({ runId: row.runId })}
            size="sm"
            type="button"
            variant="secondary"
          >
            Cancel
          </OctantButton>
        ) : null}
      </div>
    </section>
  );
}

/** The reply on the page as one text, so the results do not repeat it as a summary. */
function shownReply(
  row: AgentHierarchyRow,
  conversation: AgentRunConversationResponse | undefined,
): string | undefined {
  const said = replyBlocks(conversation?.entries ?? []).filter(
    (block) => block.kind === "assistant",
  );
  return said.at(-1)?.text ?? row.result?.text;
}

/**
 * What the subagent said. Managed conversation history is bounded and saved;
 * after restart it is stale until execution reconnects. Provider-native runs
 * may expose no conversation, and purged history cannot be restored. When the
 * conversation has nothing, the retained final reply stands in as the answer;
 * when neither exists the page explains what is missing.
 */
function AgentRunReply(props: {
  readonly row: AgentHierarchyRow;
  readonly active: boolean;
  readonly conversation?: AgentRunConversationResponse;
  readonly loading: boolean;
  readonly reconnecting: boolean;
  readonly errorMessage?: string;
}) {
  const conversation = props.conversation;
  const entries = conversation?.entries ?? [];
  const notes: string[] = [];
  // Before it has started there is no conversation to lose or reconnect to.
  if (props.row.lifecycleStatus === "waiting" && props.row.heldBeforeStart === true) {
    return (
      <p className="agent-run-detail__note" role="status">
        It has not started yet. What it says appears here.
      </p>
    );
  }
  if (conversation?.status === "stale") {
    notes.push(conversation.staleReason ?? "The live conversation is stale.");
  }
  if (props.reconnecting) notes.push(LIVE_CONVERSATION_RECONNECTING);
  if (props.errorMessage !== undefined && !notes.includes(props.errorMessage)) {
    notes.push(props.errorMessage);
  }

  if (entries.length > 0) {
    return (
      <>
        {conversation?.truncated === true ? (
          <p className="agent-run-detail__note">Earlier text was truncated.</p>
        ) : null}
        {replyBlocks(entries).map((block) =>
          block.kind === "assistant" ? (
            <Markdown
              body={block.text}
              className="thread-rich-text agent-run-detail__message"
              key={block.key}
            />
          ) : (
            <p className="agent-run-detail__event" key={block.key}>
              {block.text}
            </p>
          ),
        )}
        <ReplyNotes notes={notes} />
      </>
    );
  }

  if (props.loading && conversation === undefined) {
    return (
      <p className="agent-run-detail__note" role="status">
        Connecting to the live conversation…
      </p>
    );
  }

  const result = props.row.result;
  if (result?.text !== undefined) {
    return (
      <>
        <Markdown body={result.text} className="thread-rich-text agent-run-detail__message" />
        {result.truncated ? (
          <p className="agent-run-detail__note">The reply was truncated.</p>
        ) : null}
      </>
    );
  }

  const empty =
    result !== undefined
      ? "The reply is no longer retained."
      : conversation?.status === "unavailable"
        ? "The live conversation is unavailable for this agent."
        : props.active
          ? subagentPhase(props.row.lifecycleStatus) === "waiting"
            ? "Waiting. No reply yet."
            : "No reply yet."
          : "This agent left no reply to show.";
  return (
    <>
      <p className="agent-run-detail__note" role="status">
        {empty}
      </p>
      <ReplyNotes notes={notes} />
    </>
  );
}

/**
 * Words the limit the provider disclosed: a reset it named, or the honest
 * kind when it disclosed none. The run waits either way — the fact is what
 * the person acts on.
 */
function usageLimitFact(row: AgentHierarchyRow): string {
  const resetsAt = row.usageLimit?.resetsAt;
  const kind = row.usageLimit?.kind;
  const resetPhrase = resetsAt === undefined ? undefined : `resets ${relativeTimeLabel(resetsAt)}`;
  if (kind === "billing") {
    return resetPhrase === undefined
      ? "The provider says this plan is used up. It can run again when the plan resets."
      : `Provider reports the account's plan is exhausted; it ${resetPhrase}.`;
  }
  if (kind === "exhausted") {
    return resetPhrase === undefined
      ? "The provider's usage limit is reached. Try again when it resets."
      : `Provider usage limit is exhausted; it ${resetPhrase}.`;
  }
  return resetPhrase === undefined
    ? "The provider hit a short usage limit. Try again soon."
    : `Provider hit a temporary usage limit; it ${resetPhrase}.`;
}

function usageResumeFact(usageResume: NonNullable<AgentHierarchyRow["usageResume"]>): string {
  if (usageResume.status === "dispatched") {
    return "Resumed when the limit reset.";
  }
  if (usageResume.status === "invalidated") {
    return `Scheduled resume did not run: ${usageResume.detail ?? "the run's stop changed."}`;
  }
  return `Scheduled resume failed: ${usageResume.detail ?? "this computer could not restart the run."}`;
}

function ReplyNotes(props: { readonly notes: ReadonlyArray<string> }) {
  return (
    <>
      {props.notes.map((note) => (
        <p className="agent-run-detail__note" key={note}>
          {note}
        </p>
      ))}
    </>
  );
}

function SteerControl(props: {
  readonly task: string;
  readonly onSteer: (message: string) => void;
}) {
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  if (!open) {
    return (
      <OctantButton
        aria-label={`Steer ${props.task}`}
        onClick={() => setOpen(true)}
        size="sm"
        type="button"
        variant="secondary"
      >
        Steer
      </OctantButton>
    );
  }
  return (
    <form
      aria-label={`Steer ${props.task}`}
      className="agent-run-detail__steer"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const next = message.trim();
        if (next.length === 0) return;
        props.onSteer(next);
        setMessage("");
        setOpen(false);
      }}
    >
      <label htmlFor={fieldId}>
        Steering instruction
        <OctantInput
          autoFocus
          id={fieldId}
          onChange={(event) => setMessage(event.target.value)}
          required
          value={message}
        />
      </label>
      <div className="agent-run-detail__steer-actions">
        <OctantButton size="sm" type="submit">
          Send steering
        </OctantButton>
        <OctantButton onClick={() => setOpen(false)} size="sm" type="button" variant="ghost">
          Cancel steering
        </OctantButton>
      </div>
    </form>
  );
}

/**
 * The host records a reply as it streams, one entry per text delta, so
 * "Hello, Sam!" arrived as "Hello", ",", " Sam", "!" and rendered as
 * four paragraphs. Consecutive assistant entries are one message; a status
 * entry between them ends it.
 */
function replyBlocks(entries: ReadonlyArray<AgentRunConversationEntry>): ReadonlyArray<{
  readonly key: number;
  readonly kind: "assistant" | "status";
  readonly text: string;
}> {
  const blocks: Array<{ key: number; kind: "assistant" | "status"; text: string }> = [];
  for (const entry of entries) {
    // Tool steps are drawn where a subagent opens as its own tab; this compact
    // page keeps to what it said.
    if (entry.kind === "tool") continue;
    // The brief is the page's title already.
    if (entry.kind === "status" && entry.text.startsWith("task: ")) continue;
    const last = blocks.at(-1);
    if (entry.kind === "assistant" && last?.kind === "assistant") {
      last.text += entry.text;
      continue;
    }
    blocks.push({ key: entry.sequence, kind: entry.kind, text: entry.text });
  }
  return blocks;
}
