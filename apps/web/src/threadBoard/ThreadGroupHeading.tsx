import type { ThreadBoardGroup } from "@octant/domain/thread-board-policy";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { StatusMark } from "../ui/StatusMark";

/**
 * A group's mark, name and count, and why its threads are there, once for all
 * of them. The Board's lanes, Active work and the Inbox's Finished list are
 * headed by it, so one group reads alike wherever it is listed.
 */
export function ThreadGroupHeading(props: {
  readonly label: string;
  /** Absent for a group that is a Project, which has no state of its own. */
  readonly group?: ThreadBoardGroup | undefined;
  readonly note?: string | undefined;
  readonly count: number;
  /** Whether anything in the group runs; a mark over nothing that runs stands still. */
  readonly running: boolean;
}) {
  return (
    <>
      {props.group === undefined ? null : (
        <StatusMark state={WORK_GROUP_PRESENTATION[props.group]} still={!props.running} />
      )}
      <h2 className="oct-section-label">{props.label}</h2>
      {props.note === undefined || props.count === 0 ? null : (
        <span className="board-group-note oct-meta" title={props.note}>
          {props.note}
        </span>
      )}
      <span aria-hidden="true" className="count oct-meta">
        {props.count}
      </span>
    </>
  );
}
