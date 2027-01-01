import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { THREAD_STATUS_PRESENTATION } from "@octant/theme/status-presentation";
import { useContext, useEffect, useRef, useState } from "react";
import type { ThreadAttentionSignal } from "../notifications/threadAttention";
import { ProjectNamed } from "../projects/ProjectMark";
import {
  ListedThreadActivityContext,
  threadRowShortAge,
  useThreadAgeAt,
} from "../projects/threadRowShortAge";
import {
  boardListsEntry,
  readThreadBoard,
  type BoardEntry,
  type ThreadBoardSource,
} from "../threadBoard/readThreadBoard";
import { FailedThreadsContext } from "../threadBoard/failedThreads";
import { revealRows } from "../threadBoard/revealRows";
import { SettleThread, type SettleListed } from "../threadBoard/SettleThread";
import {
  groupThreadBoardCards,
  threadBoardCardGroup,
  threadBoardGroupLabel,
  threadBoardGroupNote,
} from "../threadBoard/threadBoardGrouping";
import { finishedOutcome } from "../threadBoard/finishedOutcome";
import { factLine } from "../surface/factLine";
import { PageSection } from "../surface/PageSection";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { StatusMark } from "../ui/StatusMark";

/** Finished threads shown before Show all, so a long list stays below what asks something. */
const FINISHED_ROWS = 25;

export interface InboxFinishedThreads {
  readonly status: "off" | "loading" | "ready" | "failed";
  /** Those whose latest turn failed first, then the finished ones. */
  readonly threads: ReadonlyArray<BoardEntry>;
  /** Asks the Board's reads again, after a thread was settled here or brought back. */
  readonly reread: () => void;
}

/**
 * The threads whose turn ended and which are not settled, as the Board lists
 * them, and the ones it lists as Paused because that turn failed. `revision`
 * is the window's existing change signal; nothing here runs on a timer. A read that fails keeps the last list.
 */
export function useInboxFinishedThreads(
  source: ThreadBoardSource | undefined,
  revision: unknown,
): InboxFinishedThreads {
  const listedAt = useContext(ListedThreadActivityContext);
  const failedThreads = useContext(FailedThreadsContext);
  const [cards, setCards] = useState<ReadonlyArray<BoardEntry>>();
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  const latest = useRef(source);
  useEffect(() => {
    latest.current = source;
  });
  const available = source !== undefined;
  const includeFolderThreads = source?.loadFolder !== undefined;
  useEffect(() => {
    const current = latest.current;
    if (!available || current === undefined) return;
    let active = true;
    readThreadBoard(
      { version: 1, statuses: ["waiting"] },
      current.loadCheckout,
      current.loadFolder,
      "any",
    ).then(
      (read) => {
        if (!active) return;
        setCards(read.cards);
        setFailed(read.partial);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [asked, available, revision, includeFolderThreads]);
  const listed = (cards ?? []).filter(
    (entry) =>
      (isFinishedEntry(entry) ||
        (threadBoardCardGroup(entry) === "paused" &&
          failedThreads.has(String(entry.card.threadId)))) &&
      boardListsEntry(entry, { includeFolderThreads, coordinators: source?.coordinators }),
  );
  return {
    status: !available ? "off" : failed ? "failed" : cards === undefined ? "loading" : "ready",
    threads: groupThreadBoardCards(listed, "status", { projects: [], listedAt })
      .flatMap((column) => column.cards)
      .toSorted((left, right) => Number(isFinishedEntry(left)) - Number(isFinishedEntry(right))),
    reread: () => setAsked((count) => count + 1),
  };
}

function isFinishedEntry(entry: BoardEntry): boolean {
  return threadBoardCardGroup(entry) === "finished";
}

/**
 * The finished threads under what needs an answer, and before them the ones
 * whose latest turn failed. Each is its own list with its own count: neither
 * asks anything, so neither the Inbox's count nor the dock badge holds them.
 */
export function InboxFinishedSection(props: {
  readonly finished: InboxFinishedThreads;
  readonly now: number;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly onOpenThread: (signal: ThreadAttentionSignal) => void;
  readonly settleListed: SettleListed | undefined;
}) {
  const [all, setAll] = useState(false);
  const { finished } = props;
  if (finished.threads.length === 0) {
    return finished.status === "failed" ? (
      <OctantAlert className="inbox-card__note" tone="warning">
        Finished threads could not be read. Refresh to try again.
      </OctantAlert>
    ) : null;
  }
  const failed = finished.threads.filter((entry) => !isFinishedEntry(entry));
  const ended = finished.threads.filter(isFinishedEntry);
  const count = ended.length;
  const shown = all ? ended : ended.slice(0, FINISHED_ROWS);
  const row = (entry: BoardEntry) => (
    <FinishedRow
      entry={entry}
      key={entry.threadId}
      now={props.now}
      onOpenThread={props.onOpenThread}
      projectName={props.projectNames.get(String(entry.projectId))}
      reread={finished.reread}
      settleListed={props.settleListed}
    />
  );
  return (
    <>
      {failed.length === 0 ? null : (
        <PageSection
          ariaLabel={`Failed (${String(failed.length)})`}
          count={failed.length}
          label={THREAD_STATUS_PRESENTATION.failed.label}
          note="Open one to see why"
        >
          <ul className="page-list">{failed.map(row)}</ul>
        </PageSection>
      )}
      {count === 0 ? null : (
        <PageSection
          ariaLabel={`Finished (${String(count)})`}
          count={count}
          label={threadBoardGroupLabel("finished")}
          note={threadBoardGroupNote("finished")}
        >
          <ul className="page-list">{shown.map(row)}</ul>
          {shown.length === count ? null : (
            <OctantButton
              onClick={(event) => revealRows(event.currentTarget, () => setAll(true))}
              size="sm"
              type="button"
              variant="ghost"
            >
              {`Show all ${String(count)}`}
            </OctantButton>
          )}
        </PageSection>
      )}
    </>
  );
}

function FinishedRow(props: {
  readonly entry: BoardEntry;
  readonly now: number;
  readonly projectName: string | undefined;
  readonly onOpenThread: (signal: ThreadAttentionSignal) => void;
  readonly settleListed: SettleListed | undefined;
  readonly reread: () => void;
}) {
  const { card } = props.entry;
  const mode = "binding" in card ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout;
  const threadId = String(card.threadId);
  const age = threadRowShortAge(
    useThreadAgeAt(threadId, props.entry.lastMeaningfulActivityAt),
    props.now,
  );
  const outcome = finishedOutcome(card);
  const open = () =>
    props.onOpenThread({
      threadId,
      reason: "turn-finished",
      title: card.title,
      source: mode,
      projectId: String(card.projectId),
    });
  const row = (
    <OctantButton className="page-row__open" onClick={open} type="button" variant="bare">
      <StatusMark
        state={
          isFinishedEntry(props.entry)
            ? THREAD_STATUS_PRESENTATION.unread
            : THREAD_STATUS_PRESENTATION.failed
        }
      />
      <span className="page-row__title">
        {card.title}
        {outcome.length === 0 ? null : <span className="oct-meta">{factLine(outcome)}</span>}
      </span>
      {props.projectName === undefined ? null : (
        <span className="page-row__meta page-row__meta--project">
          <ProjectNamed name={props.projectName} projectId={String(card.projectId)} />
        </span>
      )}
      {age === undefined ? null : <span className="page-row__age">{age}</span>}
    </OctantButton>
  );
  if (props.settleListed === undefined) {
    return (
      <li>
        <div className="page-row">{row}</div>
      </li>
    );
  }
  return (
    <li>
      <SettleThread
        onListChanged={props.reread}
        onOpenThread={open}
        onSettle={props.settleListed({ mode, threadId })}
        title={card.title}
      >
        {(settle) => (
          <div className="page-row">
            {row}
            {settle}
          </div>
        )}
      </SettleThread>
    </li>
  );
}
