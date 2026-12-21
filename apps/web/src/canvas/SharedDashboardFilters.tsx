import { useId, useMemo, useState, type ReactNode } from "react";
import type { CanvasStaticExportDocument } from "@octant/contracts/canvas-share";
import { canvasSharedChartPointsKept } from "@octant/domain/canvas-dashboard-filters";
import { OctantSelectField } from "../ui/base/OctantSelect";

type SharedBlock = CanvasStaticExportDocument["blocks"][number];
type SharedDashboard = Extract<SharedBlock, { readonly kind: "dashboard" }>;
type SharedChart = Extract<SharedBlock, { readonly kind: "chart" }>;

const ALL = "__all__";

/**
 * A shared dashboard's filters, as the host worked them out when it shared
 * the snapshot: one picker per filter above the grid, each starting at All so
 * the dashboard opens as its author drew it. A pick hides the points of each
 * chart the filters reach whose value is not the one picked; nothing is read
 * from a sheet, and what is picked is the reader's view only. A cell the
 * filters do not reach says so while something is picked.
 */
export function SharedDashboardFilters({
  dashboard,
  children,
}: {
  readonly dashboard: SharedDashboard;
  readonly children: (bar: ReactNode, cell: (block: SharedBlock) => SharedCell) => ReactNode;
}) {
  const shared = dashboard.filters;
  const [picks, setPicks] = useState<ReadonlyArray<number | undefined>>([]);
  const idPrefix = useId();
  const reached = useMemo(
    () => new Map((shared?.charts ?? []).map((chart) => [String(chart.blockId), chart.points])),
    [shared],
  );
  const picking = picks.some((pick) => pick !== undefined);
  const cell = (block: SharedBlock): SharedCell => {
    if (!picking) return { block, reached: true };
    const points = block.kind === "chart" ? reached.get(String(block.blockId)) : undefined;
    if (block.kind !== "chart" || points === undefined) return { block, reached: false };
    return {
      block: filteredChart(block, canvasSharedChartPointsKept(points, picks)),
      reached: true,
    };
  };
  if (shared === undefined) return <>{children(null, cell)}</>;
  const bar = (
    <div aria-label="Filters" className="canvas-dashboard__filters" role="group">
      {shared.filters.map((filter, index) => {
        const id = `${idPrefix}-${String(index)}`;
        const pick = picks[index];
        return (
          <div className="canvas-dashboard__filter" key={id}>
            <label className="canvas-dashboard__filter-label" htmlFor={id}>
              {filter.label}
            </label>
            <OctantSelectField
              id={id}
              onValueChange={(value) =>
                setPicks((current) => {
                  const next = shared.filters.map((_filter, at) => current[at]);
                  next[index] = value === ALL ? undefined : Number(value);
                  return next;
                })
              }
              options={[
                { id: ALL, label: "All" },
                ...filter.values.map((value, at) => ({ id: String(at), label: value })),
              ]}
              value={pick === undefined ? ALL : String(pick)}
            />
          </div>
        );
      })}
    </div>
  );
  return <>{children(bar, cell)}</>;
}

/** A shared cell as the filters leave it, and whether they reach it. */
export interface SharedCell {
  readonly block: SharedBlock;
  readonly reached: boolean;
}

/** The chart with only the points a pick keeps; none kept draws no series. */
function filteredChart(chart: SharedChart, kept: ReadonlyArray<boolean>): SharedChart {
  if (!kept.some(Boolean)) return { ...chart, series: [] };
  const series = chart.series.map((each) => {
    const [first, ...rest] = each.points.filter((_point, index) => kept[index] === true);
    return first === undefined ? each : { ...each, points: [first, ...rest] };
  });
  return { ...chart, series } as SharedChart;
}

/** Under a cell the filters do not reach, while something is picked. */
export function SharedDashboardFilterNote({ cell }: { readonly cell: SharedCell }) {
  if (cell.reached) return null;
  return <p className="canvas-dashboard__filter-note">The filters do not apply here.</p>;
}
