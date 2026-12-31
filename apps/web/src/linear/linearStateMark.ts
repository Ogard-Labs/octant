import { issueForgeState, type IssueForgeState } from "../ui/forgeState";
import {
  Circle,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  Issue,
  type IconComponent,
} from "../ui/icons";

/**
 * The mark of a Linear issue's state, by the category Linear puts the state in.
 * Every list draws this one. Work that is done is a check and work that was
 * dropped is not. Only what somebody has started is green: work that waits keeps
 * the quiet ink, so a backlog is not a column of green marks.
 */
export function linearStateMark(type: string): {
  readonly Icon: IconComponent;
  readonly forgeState: IssueForgeState;
} {
  const forgeState = issueForgeState(type);
  if (forgeState === "completed") return { Icon: CircleCheck, forgeState };
  if (forgeState === "not-planned") return { Icon: CircleSlash, forgeState };
  if (type === "started") return { Icon: Issue, forgeState: "open" };
  return {
    Icon: type === "backlog" || type === "triage" ? CircleDashed : Circle,
    forgeState: "unknown",
  };
}
