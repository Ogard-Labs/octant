import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import "../styles/board.css";
import "./active-work.css";
import type { ActiveWorkIssue, ActiveWorkKind, ActiveWorkRow } from "@octant/contracts/active-work";
import {
  THREAD_BOARD_OPEN_GROUP_ORDER,
  threadBoardGroup,
  type ThreadBoardGroup,
} from "@octant/domain/thread-board-policy";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { useContext, useMemo, useState } from "react";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { ProjectNamed } from "../projects/ProjectMark";
import { ListedThreadActivityContext, threadRowShortAge } from "../projects/threadRowShortAge";
import { useMaskedProgressLine } from "../projects/useWorkingRowLine";
import { revealRows } from "../threadBoard/revealRows";
import {
  threadBoardGroupLabel,
  threadBoardGroupNote,
  threadBoardReasonBesideGroup,
} from "../threadBoard/threadBoardGrouping";
import { PageSection } from "../surface/PageSection";
import { SettleThread, type SettleListed } from "../threadBoard/SettleThread";
import { StatusMark } from "../ui/StatusMark";
import { Bot } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import {
  activeWorkAsk,
  activeWorkTitle,
  listActiveWork,
  type ActiveWorkWaiting,
  type ListedActiveWork,
} from "./activeWorkRows";
import { useActiveWork, type ActiveWorkHost, type ActiveWorkReading } from "./useActiveWork";

/** Rows a section shows before Show all, so a long idle list stays below what needs the person. */
const SECTION_ROWS = 25;

const KIND_LABEL: Readonly<Record<ActiveWorkKind, string | undefined>> = {
  thread: undefined,
  coordinator: "Coordinator",
  subagent: "Agent",
  "routine-run": "Automation run",
};

export interface ActiveWorkViewProps {
  /** What the Inbox lists as waiting, so this page files a thread as it does; absent for a paired browser. */
  readonly inbox?: ActiveWorkWaiting;
  readonly hosts: ReadonlyArray<ActiveWorkHost>;
  /** Whether this window can open a thread of that kind on that computer. */
  readonly canOpen: (host: ActiveWorkHost, row: ActiveWorkRow) => boolean;
  readonly onOpen: (host: ActiveWorkHost, row: ActiveWorkRow) => void;
  readonly onStartThread?: () => void;
  /** Settle on this computer's finished threads; absent where the window cannot send it. */
  readonly settleListed?: SettleListed;
}

/**
 * The work that is not settled on every computer this window reaches, in the
 * Board's groups and words. Each computer answers for itself; one that does not answer is
 * named as that, with no rows.
 */
export function ActiveWorkView(props: ActiveWorkViewProps) {
  // Settling a thread here asks its computer again, as its change signal does.
  const [settled, setSettled] = useState(0);
  const hosts = useMemo(
    () =>
      settled === 0
        ? props.hosts
        : props.hosts.map((host) =>
            isThisComputer(host)
              ? { ...host, revision: `${String(host.revision)}:${String(settled)}` }
              : host,
          ),
    [props.hosts, settled],
  );
  const readings = useActiveWork(hosts);
  const listedAt = useContext(ListedThreadActivityContext);
  const now = Date.now();
  const listed = listActiveWork(props.hosts, readings, listedAt, props.inbox);
  const reading = props.hosts.some((host) => readings.get(host.hostId)?.status === "loading");
  const notes = props.hosts.flatMap((host) => {
    const note = hostNote(host, readings.get(host.hostId), now);
    return note === undefined ? [] : [{ hostId: host.hostId, note }];
  });
  return (
    <div className="active-work">
      {THREAD_BOARD_OPEN_GROUP_ORDER.map((group) => (
        <ActiveWorkSection
          canOpen={props.canOpen}
          group={group}
          inbox={props.inbox}
          key={group}
          now={now}
          onOpen={props.onOpen}
          onSettled={() => setSettled((count) => count + 1)}
          settleListed={props.settleListed}
          rows={listed
            .filter(({ row }) => threadBoardGroup(row.board) === group)
            .toSorted((left, right) => right.at.localeCompare(left.at))}
        />
      ))}
      {listed.length > 0 ? null : reading ? (
        <div className="surface-page-empty">
          <OctantEmpty layout="line" title="Reading active work…" />
        </div>
      ) : (
        <div className="surface-page-empty">
          <OctantEmpty
            detail="Threads that are working, need you or have finished show here."
            icon={<Bot size={24} />}
            layout="line"
            title={
              notes.length === 0
                ? "No active work"
                : "No active work on the computers that answered"
            }
            {...(props.onStartThread === undefined
              ? {}
              : {
                  action: (
                    <OctantButton onClick={props.onStartThread} type="button" variant="secondary">
                      Start a thread
                    </OctantButton>
                  ),
                })}
          />
        </div>
      )}
      {notes.length === 0 ? null : (
        <ul aria-label="Computers" className="active-work__notes oct-meta">
          {notes.map(({ hostId, note }) => (
            <li key={hostId}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function isThisComputer(host: ActiveWorkHost): boolean {
  return host.hostId === String(LOCAL_HOST_ID);
}

function ActiveWorkSection(props: {
  readonly group: ThreadBoardGroup;
  readonly rows: ReadonlyArray<ListedActiveWork>;
  readonly inbox: ActiveWorkWaiting | undefined;
  readonly now: number;
  readonly canOpen: ActiveWorkViewProps["canOpen"];
  readonly onOpen: ActiveWorkViewProps["onOpen"];
  readonly settleListed: SettleListed | undefined;
  readonly onSettled: () => void;
}) {
  const [all, setAll] = useState(false);
  if (props.rows.length === 0) return null;
  const label = threadBoardGroupLabel(props.group);
  const shown = all ? props.rows : props.rows.slice(0, SECTION_ROWS);
  return (
    <PageSection
      ariaLabel={`${label} (${String(props.rows.length)})`}
      count={props.rows.length}
      label={label}
      mark={{
        state: WORK_GROUP_PRESENTATION[props.group],
        still: !props.rows.some(({ row }) => row.board.reason === "executing"),
      }}
      note={threadBoardGroupNote(props.group)}
    >
      <ul className="page-list">
        {shown.map(({ host, row, at, agents }) => {
          const onOpen = props.canOpen(host, row) ? () => props.onOpen(host, row) : undefined;
          const item = (
            <ActiveWorkRowItem
              agents={agents}
              asks={
                props.group === "needs-you" && props.inbox !== undefined
                  ? activeWorkAsk(props.inbox, host, row)
                  : undefined
              }
              at={at}
              host={host}
              now={props.now}
              onOpen={onOpen}
              row={row}
            />
          );
          // A paired computer's thread is settled there, as in the sidebar, and
          // a subagent's or a routine's row stands for a run, not for a thread.
          const settleable =
            props.group === "finished" && isThisComputer(host) && row.kind === "thread";
          return (
            <li key={`${host.hostId}:${row.mode}:${row.threadId}:${row.runId ?? ""}`}>
              {props.settleListed === undefined || !settleable || row.mode === THREAD_ROUTE.text ? (
                <div className="page-row">{item}</div>
              ) : (
                <SettleThread
                  onListChanged={props.onSettled}
                  onOpenThread={onOpen}
                  onSettle={props.settleListed({ mode: row.mode, threadId: row.threadId })}
                  title={activeWorkTitle({ row })}
                >
                  {(settle) => (
                    <div className="page-row">
                      {item}
                      {settle}
                    </div>
                  )}
                </SettleThread>
              )}
            </li>
          );
        })}
      </ul>
      {shown.length === props.rows.length ? null : (
        <OctantButton
          onClick={(event) => revealRows(event.currentTarget, () => setAll(true))}
          type="button"
          variant="ghost"
        >
          {`Show all ${String(props.rows.length)}`}
        </OctantButton>
      )}
    </PageSection>
  );
}

/**
 * One row of active work, as the overview and Navigator's digest both show it.
 * Under a group's heading the heading says the state, so the row leads with its
 * Project's mark; a list with no headings leads with the state's mark. Only
 * work on another computer names its computer: naming this one on every row
 * made it look like one more place to go.
 */
export function ActiveWorkRowItem(props: {
  readonly host: ActiveWorkHost;
  readonly row: ActiveWorkRow;
  readonly now: number;
  readonly onOpen?: (() => void) | undefined;
  /** When the row's work last moved; the host's time when absent. */
  readonly at?: string;
  /** Draws the group's mark on the row, for a list with no group headings. */
  readonly marked?: boolean;
  /** What the thread asks, in its own words, where this window has read them. */
  readonly asks?: string | undefined;
  /** How many agents the row stands for; one when absent. */
  readonly agents?: number | undefined;
}) {
  const { host, row } = props;
  const at = props.at ?? row.updatedAt;
  const title = activeWorkTitle({
    row,
    ...(props.agents === undefined ? {} : { agents: props.agents }),
  });
  // Named by its thread, an agent's row already says both of these.
  const ownName = row.kind !== "subagent" || row.title !== undefined;
  const progressLine = useMaskedProgressLine(
    row.kind === "coordinator" ? row.coordinatorProgress : undefined,
    props.now,
    { projectId: row.projectId === undefined ? undefined : String(row.projectId) },
  );
  const place = [
    ownName ? KIND_LABEL[row.kind] : undefined,
    row.parentTitle === undefined || !ownName ? undefined : `For ${row.parentTitle}`,
    // A row nothing opens already says which computer to open it on.
    isThisComputer(host) || props.onOpen === undefined ? undefined : host.name,
  ].filter((fact) => fact !== undefined);
  const details = [
    progressLine,
    row.repository,
    row.branch === undefined
      ? undefined
      : row.ownWorktree === true
        ? `${row.branch} (own worktree)`
        : row.branch,
    ...row.pullRequests.map(
      (pullRequest) =>
        `PR ${reference(row, pullRequest.owner, pullRequest.repository, pullRequest.number)}`,
    ),
    ...row.issues.map((issue) => issueLabel(row, issue)),
    props.onOpen === undefined ? `Open it on ${host.name}` : undefined,
  ].filter((fact) => fact !== undefined);
  const project = row.projectName === undefined ? [] : [row.projectName];
  const age = (
    <time
      className={props.marked === true ? undefined : "page-row__age"}
      dateTime={at}
      title={absoluteTimeFormatter.format(new Date(at))}
    >
      {threadRowShortAge(at, props.now)}
    </time>
  );
  const reason =
    props.asks ?? threadBoardReasonBesideGroup(row.board.reason, row.board.waitingForAgents);
  if (props.marked !== true) return listRow();
  const body = (
    <>
      <StatusMark
        state={WORK_GROUP_PRESENTATION[threadBoardGroup(row.board)]}
        still={row.board.reason !== "executing"}
      />
      <span className="active-work__title">{title}</span>
      {reason === undefined ? null : (
        <span className="active-work__reason oct-meta" title={reason}>
          {reason}
        </span>
      )}
      <span className="active-work__facts oct-meta">
        <span className="active-work__facts-text">
          {row.projectName !== undefined ? (
            <>
              {place.map((fact) => `${fact} · `).join("")}
              <ProjectNamed name={row.projectName} projectId={row.projectId} />
              {details.map((fact) => ` · ${fact}`).join("")}
            </>
          ) : (
            [...place, ...details].join(" · ")
          )}
        </span>
        {age}
      </span>
    </>
  );
  return props.onOpen === undefined ? (
    <div className="active-work__row">{body}</div>
  ) : (
    <OctantButton
      className="active-work__row"
      onClick={props.onOpen}
      title={[...place, ...project, ...details].join(" · ")}
      type="button"
      variant="bare"
    >
      {body}
    </OctantButton>
  );

  /**
   * The overview's row: the page list's own, with the place and branch under
   * the title. What the thread asks stands there first, on the title's own
   * edge: beside the title it took the room of the title.
   */
  function listRow() {
    const facts = [...place, ...details];
    const words = (
      <>
        <span className="page-row__title">
          {title}
          {reason === undefined ? null : (
            <span className="active-work__ask oct-meta" title={reason}>
              {reason}
            </span>
          )}
          {facts.length === 0 ? null : <span className="oct-meta">{facts.join(" · ")}</span>}
        </span>
        {row.projectName === undefined ? null : (
          <span className="page-row__meta page-row__meta--project">
            <ProjectNamed name={row.projectName} projectId={row.projectId} />
          </span>
        )}
        {age}
      </>
    );
    return props.onOpen === undefined ? (
      <div className="page-row__open">{words}</div>
    ) : (
      <OctantButton className="page-row__open" onClick={props.onOpen} type="button" variant="bare">
        {words}
      </OctantButton>
    );
  }
}

/** `#7` beside the repository the row already names, `owner/name#7` for another. */
function reference(row: ActiveWorkRow, owner: string, repository: string, number: number): string {
  const name = `${owner}/${repository}`;
  return row.repository === name ? `#${String(number)}` : `${name}#${String(number)}`;
}

function issueLabel(row: ActiveWorkRow, issue: ActiveWorkIssue): string {
  return issue.forge === "linear"
    ? issue.identifier
    : `Issue ${reference(row, issue.owner, issue.repository, issue.number)}`;
}

/** What a computer that gave no full answer is said to be, and nothing about its work. */
function hostNote(
  host: ActiveWorkHost,
  reading: ActiveWorkReading | undefined,
  now: number,
): string | undefined {
  switch (reading?.status) {
    case "answered":
      return reading.work.truncated ? `${host.name} has more work than it lists here.` : undefined;
    case "unsupported":
      return `${host.name} runs an older Octant that does not list its work.`;
    case "refused":
      return `${host.name} does not let this device list its work.`;
    case "unreachable":
    case "not-connected": {
      const seen =
        host.lastReadyAt === undefined
          ? "Never connected."
          : `Last connected ${relativeTimeLabel(host.lastReadyAt, now)}.`;
      return `${host.name} is unreachable. ${seen}`;
    }
    case "loading":
      return host.reach === "connecting" ? `Connecting to ${host.name}…` : undefined;
    case undefined:
      return undefined;
  }
}
