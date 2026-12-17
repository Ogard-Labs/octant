import type { HomeBoardPlacements } from "@octant/contracts/shell";
import type { ReactNode } from "react";

/**
 * Keep the loading outline, keyboard order and narrow layout in the same order.
 * Only the default view groups its readings. A saved board, including one
 * identical to the defaults, always uses the person's placement order.
 */
export function HomeBoardGrid(props: {
  readonly overview?: boolean | undefined;
  readonly placements: HomeBoardPlacements;
  readonly children: ReadonlyArray<ReactNode>;
  readonly nextStep?: ReactNode;
}) {
  if (!props.overview) {
    return <div className="home-board__grid">{props.children}</div>;
  }
  const work: ReactNode[] = [];
  const summary: ReactNode[] = [];
  let decisions: ReactNode;
  let working: ReactNode;
  let recent: ReactNode;
  props.placements.forEach(({ id }, index) => {
    const tile = props.children[index];
    if (id === "needs-you") decisions = tile;
    else if (id === "working-now") working = tile;
    else if (id === "recent-work") recent = tile;
    else if (id === "usage" || id === "today" || id === "activity") summary.push(tile);
    else work.push(tile);
  });
  return (
    <div className="home-overview">
      {decisions}
      <div className="home-overview__work">
        {working}
        {recent}
        {props.nextStep}
        {work}
      </div>
      <div className="home-overview__summary">{summary}</div>
    </div>
  );
}
