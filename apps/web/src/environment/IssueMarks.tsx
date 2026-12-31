import type { LinearIssuePriority } from "@octant/contracts";
import { dotPaths } from "../ui/icons/dots";

/** Nine dots, three rows of three: a stair that fills with the priority, and a full block for urgent. */
const PRIORITY_DOTS: Readonly<Record<LinearIssuePriority, string>> = {
  low: "001011511",
  medium: "001051551",
  high: "005055555",
  urgent: "555555555",
};

export const PRIORITY_WORD: Readonly<Record<LinearIssuePriority, string>> = {
  low: "Low priority",
  medium: "Medium priority",
  high: "High priority",
  urgent: "Urgent",
};

/** An issue's priority in one small mark. The row's name and its tooltip say it in words. */
export function PriorityMark(props: { readonly priority: LinearIssuePriority }) {
  return (
    <svg
      aria-hidden="true"
      className="environment-issue-priority"
      data-priority={props.priority}
      fill="currentColor"
      height={16}
      viewBox="0 0 16 16"
      width={16}
    >
      <title>{PRIORITY_WORD[props.priority]}</title>
      {dotPaths([PRIORITY_DOTS[props.priority]], 16)}
    </svg>
  );
}

/** Who has the issue, by the first letter of the first name, and how many more. */
export function AssigneeMark(props: { readonly names: ReadonlyArray<string> }) {
  const [first] = props.names;
  if (first === undefined) return null;
  return (
    <span aria-hidden="true" className="environment-issue-person" title={assignedTo(props.names)}>
      <span className="environment-issue-person__initial">{initial(first)}</span>
      {props.names.length === 1 ? null : `+${String(props.names.length - 1)}`}
    </span>
  );
}

export function assignedTo(names: ReadonlyArray<string>): string {
  return `Assigned to ${names.join(", ")}`;
}

/** The first letter as a reader sees it, so a letter with an accent or an emoji stays whole. */
function initial(name: string): string {
  const [first = ""] = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
    name.trim(),
  );
  return typeof first === "string" ? first : first.segment.toLocaleUpperCase();
}
