import { useEffect, useRef } from "react";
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
import { ProjectMark } from "../../../projects/ProjectMark";
import { OctantButton } from "../../../ui/base/OctantButton";
import { homeRowProject, type HomeRowProject } from "../../homeListModel";
import { threadListId } from "../../homeListRows";
import { LOADING, readyReading, type HomeRow, type HomeWidgetReading } from "../reading";
import type { HomeReadSources, HomeSharedReads } from "./sources";

/** The Project's mark where a waiting row's own mark stands, for a thread in a named Project. */
function slotMark(project: HomeRowProject | undefined) {
  return project === undefined ? undefined : (
    <ProjectMark name={project.name} projectId={project.id} size={20} />
  );
}

/**
 * What waits on the person: each request and ask in the row it is answered
 * from, then what the person's other computers hold, which opens on that
 * computer. The head counts requests, not threads. It lists from the
 * window's own read, which the Inbox badge and the sidebar list from too, so
 * Home neither asks the host again nor disagrees with them.
 */
export function useWaitingRequestsReading(
  sources: HomeReadSources,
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
  if (source === undefined) {
    return {
      status: "unavailable",
      sentence: "This window cannot see what waits for you.",
    };
  }
  if (source.shared?.read.status === "ready" && source.shared.read.unavailable === true) {
    return { status: "failed", sentence: "Octant could not read what waits for you." };
  }
  if (rows === undefined) return LOADING;
  const requestRows = rows.map(({ request, unlisted }): HomeRow => {
    const project = homeRowProject(
      request.projectId === undefined ? undefined : String(request.projectId),
      source.projectNames,
    );
    return {
      id: `request:${pendingRequestKey(request)}`,
      ...(unlisted
        ? {}
        : { waitingThreadRowId: threadListId(String(request.threadId), request.mode) }),
      glyph: "ask",
      tone: "held",
      label: "Needs you",
      title: request.threadTitle,
      meta: [],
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
          projectName={project?.name}
          provider={source.threadProviders.get(
            threadListId(String(request.threadId), request.mode),
          )}
          request={request}
          settled={unlisted || held}
          slotMark={slotMark(project)}
        />
      ),
    };
  });
  const workflowRows = workflowQuestionsForModes(workflowQuestionRead, source?.modes).map(
    (question): HomeRow => ({
      id: `workflow-question:${String(question.runId)}:${question.requestId}:${String(question.attempt)}`,
      glyph: "ask",
      tone: "held",
      label: "Needs you",
      title: workflowQuestionHeadline(question),
      meta: [],
      custom: () => (
        <WorkflowQuestionRow
          now={now}
          onAnswered={refresh}
          presentation="slot"
          projectName={source.projectNames.get(String(question.projectId))}
          question={question}
          slotMark={slotMark(homeRowProject(String(question.projectId), source.projectNames))}
        />
      ),
    }),
  );
  const askRows = asks.map(
    (ask): HomeRow => ({
      id: waitingAskKey(ask),
      waitingThreadRowId: threadListId(String(ask.threadId), ask.mode),
      glyph: "ask",
      tone: "held",
      label: "Needs you",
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
          slotMark={slotMark(
            homeRowProject(
              ask.projectId === undefined ? undefined : String(ask.projectId),
              source.projectNames,
            ),
          )}
        />
      ),
    }),
  );
  // Answered on its own computer, in its thread there: the row's one answer
  // opens that thread, and a computer that is not connected offers none.
  const elsewhere = (source.otherComputerAsks ?? []).map((ask): HomeRow => {
    const open = source.onOpenOtherComputerAsk;
    const openThere =
      ask.readOnly || open === undefined
        ? undefined
        : () => open(ask.hostId, String(ask.request.threadId));
    return {
      id: `other-computer:${ask.hostId}:${"askId" in ask.request ? `ask:${String(ask.request.askId)}` : pendingRequestKey(ask.request)}`,
      glyph: "ask",
      tone: "held",
      label: "Needs you",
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
                className="home-section__answer window-no-drag"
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
