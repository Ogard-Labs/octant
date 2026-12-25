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
  // The Home count covers every row. Keep cached titles in Inbox only.
  const input = sources.needsYou;
  const source = input?.otherComputerAsks
    ? { ...input, otherComputerAsks: input.otherComputerAsks.filter((ask) => !ask.readOnly) }
    : input;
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
  } = usePendingRequestRows(input);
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
  // opens that thread.
  const elsewhereRow = (input: {
    readonly key: string;
    readonly hostId: string;
    readonly computer: string;
    readonly threadId: string;
    readonly title: string;
    readonly fact: string;
    readonly at?: string;
  }): HomeRow => {
    const open = source.onOpenOtherComputerAsk;
    const openThere = open === undefined ? undefined : () => open(input.hostId, input.threadId);
    return {
      id: `other-computer:${input.hostId}:${input.key}`,
      glyph: "ask",
      tone: "held",
      label: "Needs you",
      title: input.title,
      meta: [input.computer, input.fact],
      ...(input.at === undefined ? {} : { at: input.at }),
      ...(openThere === undefined
        ? {}
        : {
            onOpen: openThere,
            controls: (
              <OctantButton
                aria-label={`Open ${input.title} on ${input.computer}`}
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
  };
  const elsewhere = (source.otherComputerAsks ?? []).map(({ hostId, computer, request }) =>
    elsewhereRow({
      key: "askId" in request ? `ask:${String(request.askId)}` : pendingRequestKey(request),
      hostId,
      computer,
      threadId: String(request.threadId),
      title: request.threadTitle,
      fact: request.text,
      at: String(request.requestedAt),
    }),
  );
  // A thread there that still waits while its request could not be read.
  const waiting = (source.pairedWaiting ?? []).map((row) =>
    elsewhereRow({ ...row, key: `waiting:${row.threadId}`, fact: "Requests unavailable" }),
  );
  const items = [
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
    ...waiting,
  ];
  if (!source.pairedRequestsUnavailable) return readyReading(items);
  // The Inbox names the computer and asks it again.
  const partial = {
    sentence: "Octant could not check every computer for what waits for you.",
    action: { label: "Open Inbox", onSelect: source.onOpenInbox },
  };
  return items.length === 0
    ? { status: "failed", ...partial }
    : { status: "ready", rows: items, partial };
}
