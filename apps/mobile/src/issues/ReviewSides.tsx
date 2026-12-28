import { Activity, useState, type ReactNode } from "react";
import type { IssuesPlace } from "./issuesPlace";

/**
 * Each list owns its filters, scroll position and detail. Keep the other
 * side's state while pausing its effects, including reads and header actions.
 * Never mount a list until the person asks for it.
 */
export function ReviewSides(props: {
  readonly list: IssuesPlace["list"];
  readonly pulls: ReactNode;
  readonly issues: ReactNode;
}) {
  const [first] = useState(props.list);
  const [both, setBoth] = useState(false);
  if (!both && props.list !== first) setBoth(true);
  return (
    <>
      <Activity mode={props.list === "pulls" ? "visible" : "hidden"}>
        {both || props.list === "pulls" ? props.pulls : null}
      </Activity>
      <Activity mode={props.list === "issues" ? "visible" : "hidden"}>
        {both || props.list === "issues" ? props.issues : null}
      </Activity>
    </>
  );
}
