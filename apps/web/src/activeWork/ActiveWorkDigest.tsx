import "../styles/board.css";
import "./active-work.css";
import { threadBoardGroup, type ThreadBoardGroup } from "@octant/domain/thread-board-policy";
import { useContext } from "react";
import { ListedThreadActivityContext } from "../projects/threadRowShortAge";
import { threadBoardGroupLabel } from "../threadBoard/threadBoardGrouping";
import { OctantButton } from "../ui/base/OctantButton";
import { ActiveWorkRowItem, ageAt, type ActiveWorkViewProps } from "./ActiveWorkView";
import { useActiveWork } from "./useActiveWork";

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
      ? reading.work.rows.map((row) => ({ host, row, at: ageAt(row, listedAt) }))
      : [];
  });
  const inGroup = (group: ThreadBoardGroup) =>
    listed.filter(({ row }) => threadBoardGroup(row.board) === group);
  const summary = COUNTED_GROUPS.map((group) => ({ group, count: inGroup(group).length }))
    .filter(({ count }) => count > 0)
    .map(({ group, count }) => groupCount(group, count))
    .join(" · ");
  if (summary === "") return null;
  const needsYou = inGroup("needs-you").toSorted((left, right) => right.at.localeCompare(left.at));
  return (
    <section aria-label="Active work" className="active-work-digest">
      <header className="active-work-digest__head oct-meta">
        <h3>{summary}</h3>
        {props.onShowAll === undefined ? null : (
          <OctantButton onClick={props.onShowAll} size="sm" type="button" variant="ghost">
            Show all
          </OctantButton>
        )}
      </header>
      {needsYou.length === 0 ? null : (
        <ul className="active-work__rows">
          {needsYou.slice(0, DIGEST_ROWS).map(({ host, row, at }) => (
            <li key={`${host.hostId}:${row.mode}:${row.threadId}:${row.runId ?? ""}`}>
              <ActiveWorkRowItem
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
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
