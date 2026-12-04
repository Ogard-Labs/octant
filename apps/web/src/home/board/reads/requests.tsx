import { useEffect, useRef } from "react";
import { PendingRequestRow } from "../../../pendingRequests/PendingRequestRow";
import {
  canAnswerWaitingAsk,
  pendingRequestKey,
  waitingAskKey,
} from "../../../pendingRequests/pendingRequests";
import { usePendingRequestRows } from "../../../pendingRequests/usePendingRequestRows";
import { OFFER_RESTART_NOTICE, WaitingAskRow } from "../../../pendingRequests/WaitingAskRow";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import { LOADING, readyReading, type HomeBoardRow, type HomeWidgetReading } from "../reading";
import type { HomeBoardSources, HomeSharedReads } from "./sources";

/**
 * What waits on the person: each request and ask in the row it is answered
 * from, then what the person's other computers hold, which opens on that
 * computer. The head counts requests, not threads.
 */
export function useWaitingRequestsReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.needsYou;
  const now = useMinuteNow(sources.now);
  const { rows, answer, defer, asks, answerAsk, offerLostInRestart, refresh } =
    usePendingRequestRows(source);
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
  if (rows === undefined) return LOADING;
  const requestRows = rows.map(
    ({ request, unlisted }): HomeBoardRow => ({
      id: `request:${pendingRequestKey(request)}`,
      glyph: "ask",
      tone: "warning",
      label: "Waiting for you",
      title: request.threadTitle,
      meta: [],
      custom: (
        <PendingRequestRow
          coordinatorTitle={source.coordinatorTitles?.get(String(request.threadId))}
          now={now}
          onAnswer={answer}
          onDefer={defer}
          onOpenThread={source.onOpenThread}
          projectName={
            request.projectId === undefined
              ? undefined
              : source.projectNames.get(String(request.projectId))
          }
          provider={source.threadProviders.get(String(request.threadId))}
          request={request}
          settled={unlisted}
        />
      ),
    }),
  );
  const askRows = asks.map(
    (ask): HomeBoardRow => ({
      id: waitingAskKey(ask),
      glyph: "ask",
      tone: "warning",
      label: "Waiting for you",
      title: ask.threadTitle,
      meta: [],
      custom: (
        <WaitingAskRow
          ask={ask}
          now={now}
          onAnswer={canAnswerWaitingAsk(source.askClients, ask) ? answerAsk : undefined}
          onOpenThread={(opened) => source.onOpenAsk?.(opened)}
          projectName={
            ask.projectId === undefined ? undefined : source.projectNames.get(String(ask.projectId))
          }
        />
      ),
    }),
  );
  const elsewhere = (source.otherComputerAsks ?? []).map((ask): HomeBoardRow => {
    const open = source.onOpenOtherComputerAsk;
    return {
      id: `other-computer:${ask.hostId}:${"askId" in ask.request ? `ask:${String(ask.request.askId)}` : pendingRequestKey(ask.request)}`,
      glyph: "ask",
      tone: "warning",
      label: "Waiting for you",
      title: ask.request.threadTitle,
      meta: [ask.readOnly ? `${ask.computer} · not connected` : ask.computer],
      chip: "Waiting",
      at: String(ask.request.requestedAt),
      ...(ask.readOnly || open === undefined
        ? {}
        : { onOpen: () => open(ask.hostId, String(ask.request.threadId)) }),
    };
  });
  return readyReading([
    ...requestRows,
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
