import type {
  CodeBoardQuery,
  CodeBoardView,
  WorkBoardQuery,
  WorkBoardView,
} from "@octant/contracts";
import { useContext, useEffect, useRef, useState } from "react";
import type { CodeBoardCoordinators } from "../code/codeBoardCoordinators";
import type { ThreadAttentionSignal } from "../notifications/threadAttention";
import { ProjectNamed } from "../projects/ProjectMark";
import {
  ListedThreadActivityContext,
  threadRowShortAge,
  useThreadAgeAt,
} from "../projects/threadRowShortAge";
import { MarkDoneButton, MarkDoneMenu, type MarkThreadDone } from "../threadBoard/MarkDone";
import { boardListsEntry, readThreadBoard, type BoardEntry } from "../threadBoard/readThreadBoard";
import {
  groupThreadBoardCards,
  threadBoardCardGroup,
  threadBoardGroupLabel,
  threadBoardGroupNote,
} from "../threadBoard/threadBoardGrouping";
import { ThreadGroupHeading } from "../threadBoard/ThreadGroupHeading";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";

/** Finished threads shown before Show all, so a long list stays below what asks something. */
const FINISHED_ROWS = 25;

/** The Board's own reads, so the Inbox and the Board list the same finished threads. */
export interface InboxFinishedSource {
  readonly loadCode: (query: CodeBoardQuery) => Promise<CodeBoardView>;
  /** Absent while the window's Work threads are off. */
  readonly loadWork?: ((query: WorkBoardQuery) => Promise<WorkBoardView>) | undefined;
  readonly coordinators?: CodeBoardCoordinators | undefined;
  /** Absent where the window cannot send it. */
  readonly onMarkDone?: MarkThreadDone | undefined;
}

export interface InboxFinishedThreads {
  readonly status: "off" | "loading" | "ready" | "failed";
  readonly threads: ReadonlyArray<BoardEntry>;
  readonly reread: () => void;
}

/**
 * The threads whose turn ended and which nobody has marked Done, as the Board
 * lists them. `revision` is the window's existing change signal; nothing here
 * runs on a timer. A read that fails keeps the last list.
 */
export function useInboxFinishedThreads(
  source: InboxFinishedSource | undefined,
  revision: unknown,
): InboxFinishedThreads {
  const listedAt = useContext(ListedThreadActivityContext);
  const [cards, setCards] = useState<ReadonlyArray<BoardEntry>>();
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  const latest = useRef(source);
  useEffect(() => {
    latest.current = source;
  });
  const available = source !== undefined;
  const work = source?.loadWork !== undefined;
  useEffect(() => {
    const current = latest.current;
    if (!available || current === undefined) return;
    let active = true;
    readThreadBoard(
      { version: 1, statuses: ["waiting"] },
      current.loadCode,
      current.loadWork,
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
  }, [asked, available, revision, work]);
  const listed = (cards ?? []).filter(
    (entry) =>
      threadBoardCardGroup(entry) === "finished" &&
      boardListsEntry(entry, { work, coordinators: source?.coordinators }),
  );
  return {
    status: !available ? "off" : failed ? "failed" : cards === undefined ? "loading" : "ready",
    threads: groupThreadBoardCards(listed, "status", { projects: [], listedAt }).flatMap(
      (column) => column.cards,
    ),
    reread: () => setAsked((count) => count + 1),
  };
}

/** "8 finished threads to look at." */
export function inboxFinishedSentence(count: number): string {
  return `${String(count)} finished ${count === 1 ? "thread" : "threads"} to look at.`;
}

/**
 * The finished threads under what needs an answer. Its own list with its own
 * count: a finished thread asks nothing, so neither the Inbox's count nor the
 * dock badge holds it.
 */
export function InboxFinishedSection(props: {
  readonly finished: InboxFinishedThreads;
  readonly now: number;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly onOpenThread: (signal: ThreadAttentionSignal) => void;
  readonly onMarkDone?: MarkThreadDone | undefined;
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
  const count = finished.threads.length;
  const shown = all ? finished.threads : finished.threads.slice(0, FINISHED_ROWS);
  return (
    <section aria-label={`Finished (${String(count)})`} className="inbox-finished">
      <header className="inbox-finished__head">
        <ThreadGroupHeading
          count={count}
          group="finished"
          label={threadBoardGroupLabel("finished")}
          note={threadBoardGroupNote("finished")}
          running={false}
        />
      </header>
      <ul className="surface-list">
        {shown.map((entry) => (
          <FinishedRow
            entry={entry}
            key={entry.threadId}
            now={props.now}
            onMarkDone={props.onMarkDone}
            onOpenThread={props.onOpenThread}
            projectName={props.projectNames.get(String(entry.projectId))}
            reread={finished.reread}
          />
        ))}
      </ul>
      {shown.length === count ? null : (
        <OctantButton onClick={() => setAll(true)} size="sm" type="button" variant="ghost">
          {`Show all ${String(count)}`}
        </OctantButton>
      )}
    </section>
  );
}

function FinishedRow(props: {
  readonly entry: BoardEntry;
  readonly now: number;
  readonly projectName: string | undefined;
  readonly onOpenThread: (signal: ThreadAttentionSignal) => void;
  readonly onMarkDone: MarkThreadDone | undefined;
  readonly reread: () => void;
}) {
  const { card } = props.entry;
  const mode = "binding" in card ? "work" : "code";
  const threadId = String(card.threadId);
  const age = threadRowShortAge(
    useThreadAgeAt(threadId, props.entry.lastMeaningfulActivityAt),
    props.now,
  );
  const send = props.onMarkDone;
  const open = () =>
    props.onOpenThread({
      threadId,
      reason: "turn-finished",
      title: card.title,
      source: mode,
      projectId: String(card.projectId),
    });
  const row = (
    <OctantButton className="inbox-view__row" onClick={open} type="button" variant="bare">
      <span className="surface-row__copy">
        <span className="oct-row-label">{card.title}</span>
        <span className="oct-meta">
          {props.projectName === undefined ? null : (
            <ProjectNamed name={props.projectName} projectId={String(card.projectId)} />
          )}
          {props.projectName === undefined || age === undefined ? null : " · "}
          {age}
        </span>
      </span>
    </OctantButton>
  );
  if (send === undefined) return <li className="surface-row inbox-row">{row}</li>;
  const onMarkDone = async () => {
    if (await send({ mode, threadId }, props.reread)) props.reread();
  };
  return (
    <li className="surface-row inbox-row inbox-finished__item">
      <MarkDoneMenu onMarkDone={onMarkDone} onOpenThread={open}>
        <div className="inbox-finished__row">
          {row}
          <MarkDoneButton onMarkDone={onMarkDone} title={card.title} />
        </div>
      </MarkDoneMenu>
    </li>
  );
}
