import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useRetainQuestionnaireDrafts } from "../transcript/questionnaireDrafts";
import {
  LazyProviderQuestionCard as ProviderQuestionCard,
  LazyQuestionnaireCard as QuestionnaireCard,
} from "../transcript/LazyProviderQuestionCard";
import { QuestionnaireSummary } from "../transcript/QuestionnaireSummary";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type {
  HarnessQuestionFile,
  NativeHarnessInteractionSource,
  NativeHarnessRouteDecision,
  NativeHarnessSessionStatus,
  NativeHarnessSessionView,
} from "@octant/contracts";
import {
  NativeHarnessClientFailure,
  type NativeHarnessClient,
} from "@octant/client-runtime/native-harness-client";
import {
  nativeHarnessInterventionText,
  nativeHarnessRestartsLabel,
  nativeHarnessRouteSentence,
  nativeHarnessSessionHeld,
  nativeHarnessStatusLabel,
  nativeHarnessTaskLabel,
  sessionStatsInputOf,
  threadStats,
} from "@octant/domain";
import { AskAnswer } from "../ui/base/OctantApprovalCard";
import { useSettingsDisplay } from "../privacy/displayMask";
import { displayModelName } from "../providers/providerModelLabel";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { HarnessApprovalLostPanel, HarnessApprovalPanel } from "./HarnessApprovalPanel";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { ToolHead, ToolPart } from "../surface/ToolParts";
import "./native-harness.css";
import { OctantAlert } from "../ui/base/OctantAlert";
import { StateWord } from "../ui/StatusMark";
import type { StatusPresentation } from "@octant/theme/status-presentation";

export interface NativeHarnessSessionCardProps {
  readonly client: Pick<
    NativeHarnessClient,
    "session" | "command" | "answerQuestion" | "decideApproval"
  >;
  readonly threadId: string;
  readonly refreshIntervalMs?: number;
  /** Rows a host adds after the session's own facts, in the same form. */
  readonly facts?: ReactNode;
  /** What stands under the agents when the thread has no session. */
  readonly withoutSession?: ReactNode;
  /** The thread's agents: under what the session asks, over its numbers. */
  readonly children?: ReactNode;
  /** One agent's own page is open: only what asks the person stands over it. */
  readonly asksOnly?: boolean;
}

/** The composer's line has a tooltip to explain "cache 94%"; here the figure says it itself. */
function sessionStatText(stat: ReturnType<typeof threadStats>[number]): string {
  return stat.key === "cache" && stat.value !== undefined ? `${stat.value} from cache` : stat.text;
}

/**
 * The routing decisions as lines, one that repeats said once with its count.
 * A job left on the thread's own model is the ordinary case, so it is said in
 * plain words; the rest name the slot and model they moved between.
 */
function routeLines(routes: ReadonlyArray<NativeHarnessRouteDecision>): ReadonlyArray<{
  readonly kind: NativeHarnessRouteDecision["kind"];
  readonly line: string;
  readonly times: number;
}> {
  const lines = new Map<string, { kind: NativeHarnessRouteDecision["kind"]; times: number }>();
  for (const route of routes) {
    const sentence =
      route.kind === "inherited-parent"
        ? `${route.job}: this thread's model`
        : nativeHarnessRouteSentence(route);
    const line = `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`;
    lines.set(line, { kind: route.kind, times: (lines.get(line)?.times ?? 0) + 1 });
  }
  return [...lines].map(([line, seen]) => ({ line, ...seen }));
}

/** The session's state in the mark and tone every state list uses. */
function sessionMark(
  status: NativeHarnessSessionStatus,
): Pick<StatusPresentation, "glyph" | "tone"> {
  switch (status) {
    case "running":
      return { glyph: "spinner", tone: "progress" };
    case "failed":
      return { glyph: "x-circle", tone: "negative" };
    case "idle":
      return { glyph: "dot", tone: "neutral" };
    case "waiting-approval":
    case "paused-by-advisor":
    case "paused-by-user":
    case "budget-limited":
    case "recovery-required":
      return { glyph: "needs-you", tone: "held" };
  }
}

/**
 * The harness session for one thread, around the agents it runs: what waits
 * on the person over them, and under them its status, the routing decisions
 * that were made, and what the advisor did. The follow-ups a reply suggests are
 * the thread's on every provider and show over its composer instead.
 */
export function NativeHarnessSessionCard(props: NativeHarnessSessionCardProps) {
  const display = useSettingsDisplay();
  const childAttribution = (source: NativeHarnessInteractionSource) => (
    <span title={String(source.runId)}>
      Agent {String(source.runId).slice(0, 8)} · {display.label(source.providerName ?? "Provider")}{" "}
      · {display.label(source.modelId)}
    </span>
  );
  const [view, setView] = useState<NativeHarnessSessionView | null>();
  const requestGeneration = useRef(0);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  // Why the last answer to an approval did not land. The ask still waits, so
  // the line stays on its card while the session is read again.
  const [refusedAnswer, setRefusedAnswer] = useState<{
    readonly approvalId: string;
    readonly message: string;
  }>();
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
      setRefusedAnswer(undefined);
      try {
        const result = await props.client.decideApproval(props.threadId, {
          approvalId: String(pendingApproval.id),
          decision,
          ...(commandHosts === undefined || decision !== "approve" ? {} : { commandHosts }),
        });
        if (result.kind === "approval-refused")
          setRefusedAnswer({ approvalId: String(pendingApproval.id), message: result.message });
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
    return (
      <>
        {error === undefined ? null : (
          <OctantAlert layout="row" tone="warning">
            {error}
          </OctantAlert>
        )}
        {props.children}
      </>
    );
  }
  if (view === null)
    return (
      <>
        {null}
        {props.children}
        {props.asksOnly === true ? null : props.withoutSession}
      </>
    );
  const statsInput = sessionStatsInputOf(view);
  // The session's own token sums stay out: the thread's figure is one row of
  // the facts, "Used by this thread", read as the composer's popover and the
  // Environment panel read it. Two token counts for one thread disagreed.
  const stats = threadStats(statsInput).filter(
    (stat) =>
      stat.key !== "input" && stat.key !== "output" && !(display.enabled && stat.key === "cost"),
  );
  const paused = nativeHarnessSessionHeld(view.session.status);
  const restarts = nativeHarnessRestartsLabel(view.session.cutovers);

  const answered = view.questions.filter(
    (question) => question.status === "answered" && question.questionnaire !== undefined,
  );
  const steering = view.steering ?? [];
  // Nothing here is drawn for a session that runs and asks nothing.
  const asks =
    paused ||
    refusal !== undefined ||
    pendingApproval !== undefined ||
    pendingQuestion !== undefined ||
    steering.length > 0 ||
    answered.length > 0;
  const pause = (
    <OctantButton
      disabled={busy}
      onClick={() => void pauseOrResume()}
      size={paused ? "default" : "sm"}
      type="button"
      variant={paused ? "secondary" : "ghost"}
    >
      {paused ? "Resume" : "Pause"}
    </OctantButton>
  );
  const top = !asks ? null : (
    <section aria-label="Waiting for you" className="agents-session__asks">
      {paused ? (
        <ToolHead
          actions={pause}
          title={nativeHarnessStatusLabel(view.session.status)}
          {...(view.session.detail === undefined ? {} : { note: view.session.detail })}
        />
      ) : null}
      {refusal === undefined ? null : (
        <OctantAlert layout="row" tone="warning">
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
          approvalAnswers={view.approvalAnswers}
          {...(refusedAnswer?.approvalId === String(pendingApproval.id)
            ? { error: refusedAnswer.message }
            : {})}
          where={
            pendingApproval.source === undefined
              ? undefined
              : childAttribution(pendingApproval.source)
          }
          busy={busy}
          onDecide={(decision, commandHosts) => void decideApproval(decision, commandHosts)}
        />
      )}
      {steering.length === 0 ? null : (
        <ul aria-label="Notes for the running turn" className="native-harness-steering">
          {steering.map((note) => (
            <li key={note.id}>
              <span className="native-harness-steering__status">
                {note.status === "queued" ? "queued" : "delivered"}
              </span>{" "}
              {note.text}
            </li>
          ))}
        </ul>
      )}
      {answered.map((question) =>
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
            view.session.mode === THREAD_ROUTE.text ||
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
            <p className="native-harness-card__detail">
              {childAttribution(pendingQuestion.source)}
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
    </section>
  );
  const facts = (
    <>
      <ToolPart
        actions={
          paused ? undefined : (
            <>
              {/* Idle is nothing to report, and beside agents at work it
                  read as if nothing ran. */}
              {view.session.status === "idle" ? null : (
                <StateWord
                  state={{
                    ...sessionMark(view.session.status),
                    label: nativeHarnessStatusLabel(view.session.status),
                  }}
                />
              )}
              {pause}
            </>
          )
        }
        label="Session"
      >
        {paused || view.session.detail === undefined ? null : (
          <p className="native-harness-card__detail">{view.session.detail}</p>
        )}
        <dl className="native-harness-card__facts">
          <dt>Model</dt>
          {/* The id stays in the tooltip for a person who must copy it. */}
          <dd title={display.label(view.session.lead.modelId)}>
            {displayModelName(view.session.lead.modelId, display.label)}
          </dd>
          <dt>Turns</dt>
          <dd>{view.session.turnsRun}</dd>
          {restarts === undefined ? null : (
            <>
              <dt>Restarted from a summary</dt>
              <dd>{restarts}</dd>
            </>
          )}
          {stats.length === 0 ? null : (
            <>
              {/* How the coordination session's own requests ran, lead and
                  helpers: cache, speed, first token. */}
              <dt>Session stats</dt>
              <dd className="native-harness-card__stats" data-testid="native-harness-stats">
                {stats.map((stat) =>
                  stat.hint === undefined ? (
                    <span key={stat.key}>{sessionStatText(stat)}</span>
                  ) : (
                    <OctantTooltip key={stat.key} label={stat.hint} side="top">
                      <span data-hinted="true">{sessionStatText(stat)}</span>
                    </OctantTooltip>
                  ),
                )}
              </dd>
            </>
          )}
          {props.facts}
        </dl>
      </ToolPart>
      {view.tasks === undefined || view.tasks.length === 0 ? null : (
        <ToolPart count={view.tasks.length} label="Tasks">
          <ul aria-label="Lead tasks" className="tool-rows">
            {view.tasks.map((task, index) => (
              <li className="tool-row" key={index}>
                <span className="tool-row__name" title={task.title}>
                  {task.title}
                </span>
                <span className="tool-row__meta">{nativeHarnessTaskLabel(task.status)}</span>
              </li>
            ))}
          </ul>
        </ToolPart>
      )}
      {view.routes.length === 0 ? null : (
        <ToolPart label="Routing">
          <ul className="agents-session__log">
            {routeLines(view.routes.slice(-5)).map(({ kind, line, times }) => (
              <li className={`native-harness-route native-harness-route--${kind}`} key={line}>
                {display.label(line)}
                {times === 1 ? null : ` · ${String(times)} times`}
              </li>
            ))}
          </ul>
        </ToolPart>
      )}
      {view.interventions.length === 0 ? null : (
        <ToolPart label="Advisor">
          <ul className="agents-session__log">
            {view.interventions.slice(-5).map((intervention) => (
              <li key={String(intervention.id)}>
                <strong>{intervention.kind}</strong> {nativeHarnessInterventionText(intervention)}
              </li>
            ))}
          </ul>
        </ToolPart>
      )}
    </>
  );

  return (
    <>
      {top === null && error === undefined ? null : (
        <>
          {error === undefined ? null : (
            <OctantAlert layout="row" tone="danger">
              {error}
            </OctantAlert>
          )}
          {top}
        </>
      )}
      {props.children}
      {props.asksOnly === true ? null : facts}
    </>
  );
}
