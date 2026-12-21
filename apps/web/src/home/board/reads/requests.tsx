import { useEffect, useRef } from "react";
import { compactRelativeTimeLabel } from "../../../lib/relativeTime";
import { PendingRequestRow } from "../../../pendingRequests/PendingRequestRow";
import {
  canAnswerWaitingAsk,
  pendingRequestKey,
  waitingAskKey,
} from "../../../pendingRequests/pendingRequests";
import { usePendingRequestRows } from "../../../pendingRequests/usePendingRequestRows";
import { OFFER_RESTART_NOTICE, WaitingAskRow } from "../../../pendingRequests/WaitingAskRow";
import { WorkflowQuestionRow } from "../../../pendingRequests/WorkflowQuestionRow";
import { workflowQuestionsForModes } from "../../../pendingRequests/workflowQuestionsForModes";
import { workflowQuestionHeadline } from "../../../palette/workflowQuestionCommands";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import { OctantButton } from "../../../ui/base/OctantButton";
import { threadListId } from "../../homeListRows";
import { LOADING, readyReading, type HomeBoardRow, type HomeWidgetReading } from "../reading";
import type { HomeBoardSources, HomeSharedReads } from "./sources";

/**
 * What waits on the person: each request and ask in the row it is answered
 * from, then what the person's other computers hold, which opens on that
 * computer. The head counts requests, not threads. It lists from the
 * window's own read, which the Inbox badge and the sidebar list from too, so
 * Home neither asks the host again nor disagrees with them.
 */
export function useWaitingRequestsReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.needsYou;
  const now = useMinuteNow(sources.now);
  const {
    rows,
    answer,
    defer,
    asks,
    workflowQuestionRead,
    answerAsk,
    offerLostInRestart,
    refresh,
  } = usePendingRequestRows(source);
  // A Refresh asks the host again; the rows drawn stay until it answers.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const { generation } = shared;
  useEffect(() => {
    if (generation > 0) refreshRef.current();
  }, [generation]);
  if (
    source === undefined ||
    (source.shared?.read.status === "ready" && source.shared.read.unavailable)
  ) {
    return {
      status: "unavailable",
      sentence: "This window cannot see what waits for you.",
    };
  }
  if (rows === undefined) return LOADING;
  const requestRows = rows.map(({ request, unlisted }): HomeBoardRow => {
    const project =
      request.projectId === undefined
        ? undefined
        : source.projectNames.get(String(request.projectId));
    const deferred = request.deferredUntil !== undefined && Date.parse(request.deferredUntil) > now;
    return {
      id: `request:${pendingRequestKey(request)}`,
      ...(unlisted
        ? {}
        : { waitingThreadRowId: threadListId(String(request.threadId), request.mode) }),
      glyph: "ask",
      tone: "held",
      label: "Waiting for you",
      title: request.threadTitle,
      meta: [],
      ...(request.kind === "decision" && !unlisted && !deferred
        ? {
            decision: {
              question: request.text,
              context: `${project ?? request.threadTitle} · ${compactRelativeTimeLabel(request.requestedAt, now)}`,
              openThread: () => source.onOpenThread(request),
            },
          }
        : {}),
      custom: (held) => (
        <PendingRequestRow
          coordinatorTitle={
            request.mode === "code"
              ? source.coordinatorTitles?.get(String(request.threadId))
              : undefined
          }
          now={now}
          onAnswer={answer}
          onDefer={defer}
          onOpenThread={source.onOpenThread}
          presentation="slot"
          projectName={project}
          provider={source.threadProviders.get(
            threadListId(String(request.threadId), request.mode),
          )}
          request={request}
          settled={unlisted || held}
        />
      ),
    };
  });
  const workflowRows = workflowQuestionsForModes(workflowQuestionRead, source?.modes).map(
    (question): HomeBoardRow => ({
      id: `workflow-question:${String(question.runId)}:${question.requestId}:${String(question.attempt)}`,
      glyph: "ask",
      tone: "held",
      label: "Waiting for you",
      title: workflowQuestionHeadline(question),
      meta: [],
      custom: () => (
        <WorkflowQuestionRow
          now={now}
          onAnswered={refresh}
          presentation="slot"
          projectName={source.projectNames.get(String(question.projectId))}
          question={question}
        />
      ),
    }),
  );
  const askRows = asks.map(
    (ask): HomeBoardRow => ({
      id: waitingAskKey(ask),
      waitingThreadRowId: threadListId(String(ask.threadId), ask.mode),
      glyph: "ask",
      tone: "held",
      label: "Waiting for you",
      title: ask.threadTitle,
      meta: [],
      custom: (held) => (
        <WaitingAskRow
          ask={ask}
          now={now}
          onAnswer={canAnswerWaitingAsk(source.askClients, ask) ? answerAsk : undefined}
          onOpenThread={(opened) => source.onOpenAsk?.(opened)}
          presentation="slot"
          projectName={
            ask.projectId === undefined ? undefined : source.projectNames.get(String(ask.projectId))
          }
          settled={held}
        />
      ),
    }),
  );
  // Answered on its own computer, in its thread there: the row's one answer
  // opens that thread, and a computer that is not connected offers none.
  const elsewhere = (source.otherComputerAsks ?? []).map((ask): HomeBoardRow => {
    const open = source.onOpenOtherComputerAsk;
    const openThere =
      ask.readOnly || open === undefined
        ? undefined
        : () => open(ask.hostId, String(ask.request.threadId));
    return {
      id: `other-computer:${ask.hostId}:${"askId" in ask.request ? `ask:${String(ask.request.askId)}` : pendingRequestKey(ask.request)}`,
      glyph: "ask",
      tone: "held",
      label: "Waiting for you",
      title: ask.request.threadTitle,
      meta: [ask.computer, ask.readOnly ? "Not connected" : ask.request.text],
      at: String(ask.request.requestedAt),
      ...(openThere === undefined
        ? {}
        : {
            onOpen: openThere,
            controls: (
              <OctantButton
                aria-label={`Open ${ask.request.threadTitle} on ${ask.computer}`}
                className="home-tile__answer window-no-drag"
                onClick={openThere}
                type="button"
                variant="outline"
              >
                Open
              </OctantButton>
            ),
          }),
    };
  });
  return readyReading([
    ...requestRows,
    ...workflowRows,
    ...askRows,
    ...(offerLostInRestart
      ? [
          {
            id: "offer-restart",
            glyph: "ask" as const,
            tone: "neutral" as const,
            label: "Offer ended",
            title: OFFER_RESTART_NOTICE,
            meta: [],
          },
        ]
      : []),
    ...elsewhere,
  ]);
}
