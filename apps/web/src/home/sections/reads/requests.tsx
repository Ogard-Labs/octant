import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { ASK_PRESENTATION, type AskPresentationState } from "@octant/theme/status-presentation";
import { useEffect, useRef, useState } from "react";
import { inboxAttentionState, inboxThreadKey } from "../../../inbox/inboxModel";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { PendingRequestRow } from "../../../pendingRequests/PendingRequestRow";
import {
  canAnswerWaitingAsk,
  pendingRequestKey,
  waitingAskKey,
  type PendingRequestAnswerResult,
} from "../../../pendingRequests/pendingRequests";
import { usePendingRequestRows } from "../../../pendingRequests/usePendingRequestRows";
import { OFFER_RESTART_NOTICE, WaitingAskRow } from "../../../pendingRequests/WaitingAskRow";
import { WorkflowQuestionRow } from "../../../pendingRequests/WorkflowQuestionRow";
import { workflowQuestionsForModes } from "../../../pendingRequests/workflowQuestionsForModes";
import { workflowQuestionHeadline } from "../../../palette/workflowQuestionCommands";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import { askLine } from "../../../transcript/approvalAsk";
import { OctantButton } from "../../../ui/base/OctantButton";
import { StatusGlyph } from "../../../ui/StatusGlyph";
import { homeRowProject } from "../../homeListModel";
import { threadListId } from "../../homeListRows";
import { LOADING, readyReading, type HomeRow, type HomeWidgetReading } from "../reading";
import type { HomeReadSources, HomeSharedReads } from "./sources";

/** What a waiting row asks for, as its mark: a permission or an answer. The line under its title says where. */
function slotMark(asks: AskPresentationState) {
  return (
    <span aria-hidden="true" className="home-section__row-glyph" data-tone="held">
      <StatusGlyph glyph={ASK_PRESENTATION[asks].glyph} size={16} />
    </span>
  );
}

/** Opens the thread. Where something is asked there it says Answer…, as the request rows do. */
function openButton({
  does,
  what,
  onOpen,
}: {
  readonly does: "Answer" | "Open";
  readonly what: string;
  readonly onOpen: () => void;
}) {
  return (
    <OctantButton
      aria-label={`${does} ${what}`}
      className="home-section__answer window-no-drag"
      onClick={onOpen}
      type="button"
      variant="secondary"
    >
      {does === "Answer" ? "Answer…" : "Open"}
    </OctantButton>
  );
}

/**
 * What waits on the person: each request and ask in the row it is answered
 * from, then the threads that wait in a Project this window's list does not
 * reach, then what the person's other computers hold, which opens on that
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
  // The list drops an answered request before the thread's own row moves on.
  // For that moment the thread is not waiting: it says nothing of its own
  // until the next minute at the latest.
  const [answered, setAnswered] = useState<{ readonly thread: string; readonly at: number }>();
  const answering =
    <Item extends { readonly mode: ThreadRoute; readonly threadId: string }, Answer>(
      send: (item: Item, reply: Answer) => Promise<PendingRequestAnswerResult>,
    ) =>
    async (item: Item, reply: Answer) => {
      const result = await send(item, reply);
      if (result.status !== "refused") setAnswered({ thread: inboxThreadKey(item), at: now });
      return result;
    };
  if (source === undefined) {
    return {
      status: "unavailable",
      sentence: "This window cannot see what waits for you.",
    };
  }
  // The count above Home and the sidebar's Needs you hold every waiting
  // thread, whichever Project the window reads. One this list has no request
  // for is still a row, which opens it.
  const unlisted = (source.unlistedWaiting ?? [])
    .filter((thread) => answered?.at !== now || answered.thread !== inboxThreadKey(thread))
    .map((thread): HomeRow => {
      const project = homeRowProject(thread.projectId, source.projectNames);
      const open = source.onOpenAsk;
      const openThread =
        open === undefined
          ? undefined
          : () => open({ mode: thread.source, threadId: thread.threadId });
      const state = inboxAttentionState({ signal: thread });
      return {
        id: `thread:${inboxThreadKey(thread)}`,
        waitingThreadRowId: threadListId(thread.threadId, thread.source),
        glyph: state.glyph,
        tone: "held",
        label: "Needs you",
        title: thread.title,
        project,
        meta: [
          ...(project === undefined ? [] : [project.name]),
          thread.asks ??
            (thread.reason === "follow-up-due" ? thread.detail : undefined) ??
            state.label,
        ],
        ...(openThread === undefined
          ? {}
          : {
              onOpen: openThread,
              controls: openButton(
                thread.reason === "follow-up-due"
                  ? { does: "Open", what: thread.title, onOpen: openThread }
                  : { does: "Answer", what: thread.title, onOpen: openThread },
              ),
            }),
      };
    });
  if (source.shared?.read.status === "ready" && source.shared.read.unavailable === true) {
    const sentence = "Octant could not read what waits for you.";
    return unlisted.length === 0
      ? { status: "failed", sentence }
      : {
          status: "ready",
          rows: unlisted,
          partial: { sentence, action: { label: "Try again", onSelect: source.shared.refresh } },
        };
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
            request.mode === THREAD_ROUTE.checkout
              ? source.coordinatorTitles?.get(String(request.threadId))
              : undefined
          }
          now={now}
          onAnswer={answering(answer)}
          onDefer={defer}
          onOpenThread={source.onOpenThread}
          presentation="slot"
          projectName={project?.name}
          provider={source.threadProviders.get(
            threadListId(String(request.threadId), request.mode),
          )}
          request={request}
          settled={unlisted || held}
          slotMark={slotMark(request.kind === "approval" ? "approval" : "user-input")}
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
          slotMark={slotMark("user-input")}
        />
      ),
    }),
  );
  const askRows = asks.map((ask): HomeRow => ({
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
        onAnswer={canAnswerWaitingAsk(source.askClients, ask) ? answering(answerAsk) : undefined}
        onOpenThread={(opened) => source.onOpenAsk?.(opened)}
        presentation="slot"
        projectName={
          ask.projectId === undefined ? undefined : source.projectNames.get(String(ask.projectId))
        }
        settled={held}
        slotMark={slotMark(
          ask.kind === "tool-approval" || ask.kind === "browser-approval"
            ? "approval"
            : "user-input",
        )}
      />
    ),
  }));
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
      ...(openThere === undefined
        ? {}
        : {
            ...(input.at === undefined ? {} : { at: input.at }),
            onOpen: openThere,
            controls: openButton({
              does: "Answer",
              what: `${input.title} on ${input.computer}`,
              onOpen: openThere,
            }),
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
      fact: "askId" in request ? request.text : askLine(request),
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
    ...unlisted,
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
