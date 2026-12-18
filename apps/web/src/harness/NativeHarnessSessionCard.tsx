import { useRetainQuestionnaireDrafts } from "../transcript/questionnaireDrafts";
import {
  LazyProviderQuestionCard as ProviderQuestionCard,
  LazyQuestionnaireCard as QuestionnaireCard,
} from "../transcript/LazyProviderQuestionCard";
import { QuestionnaireSummary } from "../transcript/QuestionnaireSummary";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type {
  HarnessQuestionFile,
  NativeHarnessRouteDecision,
  NativeHarnessSessionStatus,
  NativeHarnessSessionView,
} from "@octant/contracts";
import {
  NativeHarnessClientFailure,
  type NativeHarnessClient,
} from "@octant/client-runtime/native-harness-client";
import {
  nativeHarnessSessionHeld,
  nativeHarnessStatusLabel,
  nativeHarnessTaskLabel,
  sessionStatsInputOf,
  threadStats,
} from "@octant/domain";
import { AskAnswer } from "../ui/base/OctantApprovalCard";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { HarnessApprovalLostPanel, HarnessApprovalPanel } from "./HarnessApprovalPanel";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import "./native-harness.css";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { readableModelId } from "../providers/providerModelLabel";
import { compactTokenCount } from "../context/contextInspectorModel";
import type { StatusTone } from "@octant/theme/status-presentation";

export interface NativeHarnessSessionCardProps {
  readonly client: Pick<
    NativeHarnessClient,
    "session" | "command" | "answerQuestion" | "decideApproval"
  >;
  readonly threadId: string;
  readonly refreshIntervalMs?: number;
  /** Rows a host adds after the session's own facts, in the same form. */
  readonly facts?: ReactNode;
  /** What stands in the card's place when the thread has no session. */
  readonly withoutSession?: ReactNode;
}

function describeRoute(decision: NativeHarnessRouteDecision): string {
  const model = "candidate" in decision ? String(decision.candidate.modelId) : undefined;
  switch (decision.kind) {
    case "inherited-parent":
      return `${decision.job}: inherited parent model (${model})`;
    case "primary":
      return `${decision.job} → ${decision.slotId} (${model})`;
    case "failure-fallback":
      return `${decision.job} → ${decision.slotId}: fell back to ${model} after ${decision.reason}`;
    case "reverted-to-primary":
      return `${decision.job} → ${decision.slotId}: back on ${model}`;
    case "overflow-promotion":
      return `${decision.job} → ${decision.slotId}: promoted to ${model} for ${decision.requiredTokens} tokens`;
    case "unconfigured-slot":
      return `${decision.job}: slot ${decision.requestedSlotId} is not configured, ran on ${decision.slotId} (${model})`;
    case "unroutable":
      return `${decision.job} → ${decision.slotId}: no model (${decision.reason})`;
  }
}

/** The session's state on the shared chip, in the tone every state list uses. */
function statusTone(status: NativeHarnessSessionStatus): StatusTone {
  switch (status) {
    case "running":
      return "progress";
    case "failed":
      return "negative";
    case "idle":
      return "neutral";
    case "waiting-approval":
    case "paused-by-advisor":
    case "paused-by-user":
    case "budget-limited":
    case "recovery-required":
      return "held";
  }
}

/**
 * The harness session for one thread: its status, the routing decisions that
 * were made, and what the advisor did. The follow-ups a reply suggests are
 * the thread's on every provider and show over its composer instead.
 */
export function NativeHarnessSessionCard(props: NativeHarnessSessionCardProps) {
  const [view, setView] = useState<NativeHarnessSessionView | null>();
  const requestGeneration = useRef(0);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const [draftAnswer, setDraftAnswer] = useState("");

  const load = useCallback(async () => {
    // A response for a thread the card has left must not paint over the one it
    // is showing now, and neither must a response after unmount.
    const generation = ++requestGeneration.current;
    try {
      const next = await props.client.session(props.threadId);
      if (requestGeneration.current !== generation) return;
      setView(next);
      setError(undefined);
    } catch (failure) {
      if (requestGeneration.current !== generation) return;
      setError(
        failure instanceof NativeHarnessClientFailure
          ? failure.message
          : "The harness session is unavailable.",
      );
    }
  }, [props.client, props.threadId]);

  useEffect(
    () => () => {
      requestGeneration.current += 1;
    },
    [],
  );

  const draftScope = `harness:${props.threadId}`;
  useRetainQuestionnaireDrafts(
    draftScope,
    view === undefined || (view !== null && String(view.session.threadId) !== props.threadId)
      ? undefined
      : view === null || view.session.status === "recovery-required"
        ? []
        : view.questions
            .filter((entry) => entry.status === "pending")
            .map((entry) => String(entry.id)),
  );
  const pendingQuestion =
    view === null ||
    view === undefined ||
    view.session.status === "recovery-required" ||
    String(view.session.threadId) !== props.threadId
      ? undefined
      : view.questions.find((question) => question.status === "pending");
  const pendingApproval = view?.approvals?.find((approval) => approval.status === "pending");
  useEffect(() => {
    let inFlight = false;
    const tick = () => {
      // A host read can outlast the interval; overlapping it only queues work
      // the newer response will discard.
      if (inFlight) return;
      inFlight = true;
      void load().finally(() => {
        inFlight = false;
      });
    };
    tick();
    // A pending question deserves a quicker refresh: the lead is blocked on it.
    return scheduleVisibleInterval(
      tick,
      props.refreshIntervalMs ??
        (pendingQuestion === undefined && pendingApproval === undefined ? 5_000 : 1_500),
    );
  }, [load, props.refreshIntervalMs, pendingQuestion === undefined, pendingApproval === undefined]);

  const decideApproval = useCallback(
    async (
      decision: "approve" | "approve-always" | "deny",
      commandHosts: ReadonlyArray<{ readonly host: string; readonly port: number }> | undefined,
    ) => {
      if (pendingApproval === undefined || busy) return;
      setBusy(true);
      try {
        const result = await props.client.decideApproval(props.threadId, {
          approvalId: String(pendingApproval.id),
          decision,
          ...(commandHosts === undefined || decision !== "approve" ? {} : { commandHosts }),
        });
        if (result.kind === "approval-refused") setError(result.message);
        await load();
      } finally {
        setBusy(false);
      }
    },
    [pendingApproval, busy, props.client, props.threadId, load],
  );

  const answerQuestion = useCallback(
    async (answer: string, attachments?: ReadonlyArray<HarnessQuestionFile>) => {
      if (pendingQuestion === undefined || busy) return false;
      setBusy(true);
      try {
        const result = await props.client.answerQuestion(
          props.threadId,
          // A subagent's secret question takes its answer as `secretAnswer`, never kept.
          pendingQuestion.secret === true
            ? { questionId: String(pendingQuestion.id), secretAnswer: answer }
            : {
                questionId: String(pendingQuestion.id),
                answer,
                ...(attachments === undefined ? {} : { attachments }),
              },
        );
        if (result.kind === "question-refused") setError(result.message);
        if (result.kind === "question-answered") setDraftAnswer("");
        await load();
        if (result.kind === "question-answered" && attachments?.length)
          return { acceptedFiles: result.question.answerAttachments ?? [] };
        return result.kind === "question-answered";
      } finally {
        setBusy(false);
      }
    },
    [pendingQuestion, busy, props.client, props.threadId, load],
  );

  const pauseOrResume = useCallback(async () => {
    if (view === null || view === undefined || busy) return;
    setBusy(true);
    try {
      const held = nativeHarnessSessionHeld(view.session.status);
      const result = await props.client.command(props.threadId, {
        kind: held ? "resume-native-harness-session" : "pause-native-harness-session",
        sessionId: view.session.id,
        expectedVersion: view.session.version,
        ...(view.session.status === "recovery-required"
          ? { continueInterrupted: true as const }
          : {}),
      });
      // A resume the host refused says what stands in the way; dropping it
      // would leave a button that silently does nothing.
      setRefusal(result.kind === "native-harness-session-refused" ? result.message : undefined);
      await load();
    } finally {
      setBusy(false);
    }
  }, [props.client, props.threadId, view, busy, load]);

  if (view === undefined) {
    // The Agents tab mounts this card above the run hierarchy, which shows
    // the tab's one loading line; a second spinner here stacked two.
    return error === undefined ? null : <OctantAlert tone="warning">{error}</OctantAlert>;
  }
  if (view === null) return props.withoutSession ?? null;
  const statsInput = sessionStatsInputOf(view);
  // Token figures take the one compact form the composer's popover and the
  // Environment panel use ("48.2K"), so three readings of usage never look
  // like three different units.
  const stats = threadStats(statsInput).map((stat) =>
    statsInput.usage === undefined || (stat.key !== "input" && stat.key !== "output")
      ? stat
      : {
          ...stat,
          text:
            stat.key === "input"
              ? `↑ ${compactTokenCount(statsInput.usage.inputTokens)} in`
              : `↓ ${compactTokenCount(statsInput.usage.outputTokens)} out`,
        },
  );
  const paused = nativeHarnessSessionHeld(view.session.status);

  return (
    <section aria-label="Agent coordination" className="native-harness-card">
      <div className="native-harness-card__head">
        <h3>Agent coordination</h3>
        <OctantStatusChip tone={statusTone(view.session.status)}>
          {nativeHarnessStatusLabel(view.session.status)}
        </OctantStatusChip>
        <OctantButton
          disabled={busy}
          onClick={() => void pauseOrResume()}
          size="sm"
          variant="secondary"
        >
          {paused ? "Resume" : "Pause"}
        </OctantButton>
      </div>
      {view.session.detail === undefined ? null : (
        <p className="native-harness-card__detail">{view.session.detail}</p>
      )}
      {refusal === undefined ? null : (
        <OctantAlert className="native-harness-card__detail" tone="warning">
          {refusal}
        </OctantAlert>
      )}
      {pendingApproval === undefined ? null : pendingApproval.source === undefined &&
        view.session.status === "recovery-required" ? (
        // A restart took the call this approval guarded; deciding it cannot make
        // it run, so only the resume that settles it is offered.
        <HarnessApprovalLostPanel approval={pendingApproval}>
          <AskAnswer disabled={busy} onClick={() => void pauseOrResume()} tone="proceed">
            Resume
          </AskAnswer>
        </HarnessApprovalLostPanel>
      ) : (
        <HarnessApprovalPanel
          approval={pendingApproval}
          busy={busy}
          onDecide={(decision, commandHosts) => void decideApproval(decision, commandHosts)}
        />
      )}
      {view.steering === undefined || view.steering.length === 0 ? null : (
        <ul aria-label="Notes for the running turn" className="native-harness-steering">
          {view.steering.map((note) => (
            <li key={note.id}>
              <span className="native-harness-steering__status">
                {note.status === "queued" ? "queued" : "delivered"}
              </span>{" "}
              {note.text}
            </li>
          ))}
        </ul>
      )}
      {view.questions
        .filter(
          (question) => question.status === "answered" && question.questionnaire !== undefined,
        )
        .map((question) =>
          question.questionnaire === undefined || question.answer === undefined ? null : (
            <QuestionnaireSummary
              key={String(question.id)}
              prompt={question.prompt}
              questionnaire={question.questionnaire}
              answer={question.answer}
              files={question.answerAttachments}
            />
          ),
        )}
      {pendingQuestion === undefined ? null : pendingQuestion.secret === true ? (
        <ProviderQuestionCard
          key={String(pendingQuestion.id)}
          onAnswer={answerQuestion}
          options={[]}
          prompt={pendingQuestion.prompt}
          secret
        />
      ) : pendingQuestion.questionnaire !== undefined ? (
        <QuestionnaireCard
          key={String(pendingQuestion.id)}
          draftIdentity={{ scope: draftScope, requestId: String(pendingQuestion.id) }}
          prompt={pendingQuestion.prompt}
          fileTarget={
            view.session.mode === "chat" ||
            pendingQuestion.source !== undefined ||
            pendingQuestion.attachmentKinds === undefined
              ? undefined
              : {
                  threadId: props.threadId,
                  kinds: pendingQuestion.attachmentKinds,
                  imageMediaTypes: pendingQuestion.imageMediaTypes,
                }
          }
          questionnaire={pendingQuestion.questionnaire}
          onAnswer={answerQuestion}
        />
      ) : (
        <form
          aria-label={
            pendingQuestion.source === undefined
              ? "Question from the lead"
              : "Question from an agent"
          }
          className="native-harness-question"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = draftAnswer.trim();
            if (trimmed.length > 0) void answerQuestion(trimmed);
          }}
        >
          {pendingQuestion.source === undefined ? null : (
            <p className="native-harness-card__detail" title={String(pendingQuestion.source.runId)}>
              Child {String(pendingQuestion.source.runId).slice(0, 8)} ·{" "}
              {pendingQuestion.source.providerName ?? "Provider"} · {pendingQuestion.source.modelId}
            </p>
          )}
          <p className="native-harness-question__prompt">{pendingQuestion.prompt}</p>
          {pendingQuestion.options.length === 0 ? null : (
            <div className="native-harness-chips">
              {pendingQuestion.options.map((option) => (
                <OctantButton
                  disabled={busy}
                  key={option}
                  onClick={() => void answerQuestion(option)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {option}
                </OctantButton>
              ))}
            </div>
          )}
          <div className="native-harness-panel__actions">
            <OctantInput
              aria-label="Answer"
              onChange={(event) => setDraftAnswer(event.target.value)}
              placeholder="Type an answer"
              value={draftAnswer}
            />
            <OctantButton
              disabled={busy || draftAnswer.trim().length === 0}
              type="submit"
              variant="default"
            >
              Send answer
            </OctantButton>
          </div>
        </form>
      )}
      <dl className="native-harness-card__facts">
        <dt>Model</dt>
        {/* The id stays in the tooltip for a person who must copy it. */}
        <dd title={String(view.session.lead.modelId)}>
          {readableModelId(String(view.session.lead.modelId))}
        </dd>
        <dt>Turns</dt>
        <dd>{view.session.turnsRun}</dd>
        {/* "Restarted from a summary 0 times" told a person nothing. */}
        {view.session.cutovers === 0 ? null : (
          <>
            <dt>Restarted from a summary</dt>
            <dd>
              {view.session.cutovers === 1 ? "Once" : `${String(view.session.cutovers)} times`}
            </dd>
          </>
        )}
        {stats.length === 0 ? null : (
          <>
            {/* The coordination session's own requests, lead and helpers: not
                the thread's turns the composer counts, so it says whose. */}
            <dt>Session usage</dt>
            <dd className="native-harness-card__stats" data-testid="native-harness-stats">
              {stats.map((stat) =>
                stat.hint === undefined ? (
                  <span key={stat.key}>{stat.text}</span>
                ) : (
                  <OctantTooltip key={stat.key} label={stat.hint} side="top">
                    <span data-hinted="true">{stat.text}</span>
                  </OctantTooltip>
                ),
              )}
            </dd>
          </>
        )}
        {props.facts}
      </dl>
      {view.tasks === undefined || view.tasks.length === 0 ? null : (
        <>
          <h4>Tasks</h4>
          <ul className="native-harness-card__list" aria-label="Lead tasks">
            {view.tasks.map((task, index) => (
              <li key={index}>
                <span className="native-harness-steering__status">
                  {nativeHarnessTaskLabel(task.status)}
                </span>{" "}
                {task.title}
              </li>
            ))}
          </ul>
        </>
      )}
      {view.routes.length === 0 ? null : (
        <>
          <h4>Routing</h4>
          <ul className="native-harness-card__list">
            {view.routes.slice(-5).map((decision, index) => (
              <li
                className={`native-harness-route native-harness-route--${decision.kind}`}
                key={index}
              >
                {describeRoute(decision)}
              </li>
            ))}
          </ul>
        </>
      )}
      {view.interventions.length === 0 ? null : (
        <>
          <h4>Advisor</h4>
          <ul className="native-harness-card__list">
            {view.interventions.slice(-5).map((intervention) => (
              <li key={String(intervention.id)}>
                <strong>{intervention.kind}</strong>{" "}
                {intervention.kind === "redirect"
                  ? intervention.instruction
                  : intervention.kind === "second-opinion"
                    ? intervention.answer
                    : intervention.reason}
              </li>
            ))}
          </ul>
        </>
      )}
      {error === undefined ? null : (
        <OctantAlert className="native-harness-panel__error" tone="danger">
          {error}
        </OctantAlert>
      )}
    </section>
  );
}
