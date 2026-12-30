import "../styles/board.css";
import "./active-work.css";
import { threadBoardGroup, type ThreadBoardGroup } from "@octant/domain/thread-board-policy";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { useContext } from "react";
import { ListedThreadActivityContext } from "../projects/threadRowShortAge";
import { PageSection } from "../surface/PageSection";
import { threadBoardGroupLabel, threadBoardGroupNote } from "../threadBoard/threadBoardGrouping";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { Bot } from "../ui/icons";
import { ActiveWorkRowItem, ageAt, type ActiveWorkViewProps } from "./ActiveWorkView";
import type { ActiveWorkRow } from "@octant/contracts/active-work";
import { useActiveWork, type ActiveWorkHost } from "./useActiveWork";

/** Rows that need the person shown before the rest is left to the overview. */
const DIGEST_ROWS = 4;

export interface ActiveWorkDigestProps {
  readonly hosts: ActiveWorkViewProps["hosts"];
  readonly canOpen: ActiveWorkViewProps["canOpen"];
  readonly onOpen: ActiveWorkViewProps["onOpen"];
  /** Opens the whole overview. */
  readonly onShowAll?: () => void;
  /** Puts a thread that needs the person on the desk the digest stands beside; absent where there is no desk. */
  readonly onPin?: ActiveWorkViewProps["onOpen"];
  readonly canPin?: ActiveWorkViewProps["canOpen"];
  /** True for a thread the desk already shows, which says so where Pin would stand. */
  readonly isPinned?: ActiveWorkViewProps["canOpen"];
  /**
   * Threads of this window that wait for the person without the host saying so
   * in their row, such as a finished reply that ends in a question. They count
   * as Needs you here because the Inbox lists them.
   */
  readonly alsoWaiting?: (host: ActiveWorkHost, row: ActiveWorkRow) => boolean;
  /** What a waiting thread asks, in its own words, where this window has read them. */
  readonly asks?: (host: ActiveWorkHost, row: ActiveWorkRow) => string | undefined;
  /**
   * The digest is the page and not a card over something else: every counted
   * group has its rows, and nothing to show is said.
   */
  readonly whole?: boolean;
}

/** The groups the digest counts, in the Board's order; Paused and Waiting ask for nothing. */
const COUNTED_GROUPS = ["needs-you", "working", "finished"] as const;

/** "1 needs you", "2 need you", "3 working", "1 finished". */
function groupCount(group: ThreadBoardGroup, count: number): string {
  const label = threadBoardGroupLabel(group).toLowerCase();
  return `${String(count)} ${count > 1 && group === "needs-you" ? "need you" : label}`;
}

/**
 * What needs the person, what is working and what has finished, in a few
 * lines: the overview's own rows and the Board's own groups, for a surface that
 * has room for a glance and not for the page. It says nothing when there is
 * none of them.
 */
export function ActiveWorkDigest(props: ActiveWorkDigestProps) {
  const readings = useActiveWork(props.hosts);
  const listedAt = useContext(ListedThreadActivityContext);
  const now = Date.now();
  const listed = props.hosts.flatMap((host) => {
    const reading = readings.get(host.hostId);
    return reading?.status === "answered"
      ? reading.work.rows.map((row) => ({
          host,
          row:
            threadBoardGroup(row.board) === "finished" && props.alsoWaiting?.(host, row) === true
              ? { ...row, board: { status: "waiting", reason: "decision-pending" } as const }
              : row,
          at: ageAt(row, listedAt),
        }))
      : [];
  });
  const inGroup = (group: ThreadBoardGroup) =>
    listed.filter(({ row }) => threadBoardGroup(row.board) === group);
  const summary = COUNTED_GROUPS.map((group) => ({ group, count: inGroup(group).length }))
    .filter(({ count }) => count > 0)
    .map(({ group, count }) => groupCount(group, count))
    .join(" · ");
  const newestFirst = (group: ThreadBoardGroup) =>
    inGroup(group).toSorted((left, right) => right.at.localeCompare(left.at));
  const showAll =
    props.onShowAll === undefined ? null : (
      <OctantButton onClick={props.onShowAll} size="sm" type="button" variant="ghost">
        Show all
      </OctantButton>
    );
  if (props.whole === true) return page();
  if (summary === "") return null;
  const needsYou = newestFirst("needs-you");
  return (
    <section aria-label="Active work" className="active-work-digest">
      <header className="active-work-digest__head oct-meta">
        <h3>{summary}</h3>
        {showAll}
      </header>
      {needsYou.length === 0 ? null : (
        <ul className="active-work__rows">
          {needsYou.slice(0, DIGEST_ROWS).map(({ host, row, at }) => (
            <li key={`${host.hostId}:${row.mode}:${row.threadId}:${row.runId ?? ""}`}>
              <ActiveWorkRowItem
                asks={props.asks?.(host, row)}
                at={at}
                host={host}
                marked
                now={now}
                row={row}
                {...(props.canOpen(host, row) ? { onOpen: () => props.onOpen(host, row) } : {})}
              />
              {props.onPin !== undefined && props.canPin?.(host, row) === true ? (
                <OctantButton
                  aria-label={`Pin ${row.title ?? "Agent"} to the desk`}
                  className="active-work-digest__pin"
                  onClick={() => props.onPin?.(host, row)}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Pin
                </OctantButton>
              ) : props.isPinned?.(host, row) === true ? (
                <span className="active-work-digest__pinned oct-meta">On desk</span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  /** The groups as a list page's parts; Show all stands on the first of them. */
  function page() {
    const parts = COUNTED_GROUPS.map((group) => ({ group, rows: newestFirst(group) })).filter(
      ({ rows }) => rows.length > 0,
    );
    const asking = props.hosts.some((host) => readings.get(host.hostId)?.status === "loading");
    return (
      <section aria-label="Active work" className="active-work-digest active-work-digest--whole">
        {parts.length > 0 || asking ? null : (
          <OctantEmpty
            detail="Threads that are working, need you or have finished show here."
            icon={<Bot size={24} />}
            layout="line"
            title="Nothing is running and nothing waits for you"
          />
        )}
        {parts.map(({ group, rows }, index) => (
          <PageSection
            actions={index === 0 ? showAll : undefined}
            ariaLabel={`${threadBoardGroupLabel(group)} (${String(rows.length)})`}
            count={rows.length}
            key={group}
            label={threadBoardGroupLabel(group)}
            mark={{
              state: WORK_GROUP_PRESENTATION[group],
              still: !rows.some(({ row }) => row.board.reason === "executing"),
            }}
            note={threadBoardGroupNote(group)}
          >
            <ul className="page-list">
              {rows.slice(0, DIGEST_ROWS).map(({ host, row, at }) => (
                <li key={`${host.hostId}:${row.mode}:${row.threadId}:${row.runId ?? ""}`}>
                  <div className="page-row">
                    <ActiveWorkRowItem
                      asks={group === "needs-you" ? props.asks?.(host, row) : undefined}
                      at={at}
                      host={host}
                      now={now}
                      row={row}
                      {...(props.canOpen(host, row)
                        ? { onOpen: () => props.onOpen(host, row) }
                        : {})}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </PageSection>
        ))}
      </section>
    );
  }
}
