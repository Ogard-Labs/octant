import "../styles/board.css";
import "./active-work.css";
import { useContext } from "react";
import { ListedThreadActivityContext } from "../projects/threadRowShortAge";
import { threadBoardStatusLabel } from "../threadBoard/threadBoardGrouping";
import { OctantButton } from "../ui/base/OctantButton";
import { ActiveWorkRowItem, ageAt, type ActiveWorkViewProps } from "./ActiveWorkView";
import { useActiveWork } from "./useActiveWork";

/** Waiting rows shown before the rest is left to the overview. */
const DIGEST_ROWS = 4;

export interface ActiveWorkDigestProps {
  readonly hosts: ActiveWorkViewProps["hosts"];
  readonly canOpen: ActiveWorkViewProps["canOpen"];
  readonly onOpen: ActiveWorkViewProps["onOpen"];
  /** Opens the whole overview. */
  readonly onShowAll?: () => void;
  /** Puts a waiting thread on the desk the digest stands beside; absent where there is no desk. */
  readonly onPin?: ActiveWorkViewProps["onOpen"];
  readonly canPin?: ActiveWorkViewProps["canOpen"];
}

/**
 * What is waiting and what is running, in a few lines: the overview's own rows
 * and the Board's own words, for a surface that has room for a glance and not
 * for the page. It says nothing when nothing is waiting or running.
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
  const waiting = listed
    .filter(({ row }) => row.board.status === "waiting")
    .toSorted((left, right) => right.at.localeCompare(left.at));
  const running = listed.filter(({ row }) => row.board.status === "in-progress").length;
  if (waiting.length === 0 && running === 0) return null;
  const summary = [
    waiting.length === 0
      ? undefined
      : `${String(waiting.length)} ${threadBoardStatusLabel("waiting").toLowerCase()}`,
    running === 0
      ? undefined
      : `${String(running)} ${threadBoardStatusLabel("in-progress").toLowerCase()}`,
  ]
    .filter((part) => part !== undefined)
    .join(" · ");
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
      {waiting.length === 0 ? null : (
        <ul className="active-work__rows">
          {waiting.slice(0, DIGEST_ROWS).map(({ host, row, at }) => (
            <li key={`${host.hostId}:${row.mode}:${row.threadId}:${row.runId ?? ""}`}>
              <ActiveWorkRowItem
                at={at}
                host={host}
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
