import { createContext, useContext, useId, useMemo, useState, type ReactNode } from "react";
import type { CanvasBlock, CanvasDashboardBlock } from "@octant/contracts/canvas";
import {
  canvasBlockSheetRef,
  canvasDashboardFilterSource,
  canvasDashboardKeepRow,
  canvasSameSheet,
  type CanvasDashboardFilterChoice,
  type CanvasDashboardSheetRef,
} from "@octant/domain/canvas-dashboard-filters";
import { OctantSelectField } from "../../ui/base/OctantSelect";

/**
 * What a dashboard's filters ask of the cells drawn inside it: the sheet they
 * read, and which of its rows a chart drawn from it keeps. Undefined outside a
 * filtered dashboard, and `keepRow` undefined while nothing is picked.
 */
export interface DashboardFilterView {
  readonly sheet: CanvasDashboardSheetRef;
  readonly keepRow: ((row: number) => boolean) | undefined;
}

const DashboardFilterContext = createContext<DashboardFilterView | undefined>(undefined);

/** The filters of the dashboard a cell is drawn in, if any. */
export function useDashboardFilter(): DashboardFilterView | undefined {
  return useContext(DashboardFilterContext);
}

const ALL = "__all__";

/**
 * A dashboard's filters: one picker per filter column, above the grid, and the
 * picked rows handed to every cell drawn inside. Each picker starts at All, so
 * the dashboard opens as its author drew it; what is picked is the reader's
 * view and is never written to the Canvas.
 */
export function DashboardFilters({
  dashboard,
  blocks,
  children,
}: {
  readonly dashboard: CanvasDashboardBlock;
  readonly blocks: ReadonlyArray<CanvasBlock>;
  readonly children: (bar: ReactNode) => ReactNode;
}) {
  const source = useMemo(() => canvasDashboardFilterSource(dashboard, blocks), [dashboard, blocks]);
  const [choice, setChoice] = useState<CanvasDashboardFilterChoice>({});
  const idPrefix = useId();
  const view = useMemo<DashboardFilterView | undefined>(
    () =>
      source === undefined
        ? undefined
        : { sheet: source.sheet, keepRow: canvasDashboardKeepRow(source, choice) },
    [source, choice],
  );
  if (source === undefined || source.filters.length === 0) return <>{children(null)}</>;
  const bar = (
    <div aria-label="Filters" className="canvas-dashboard__filters" role="group">
      {source.filters.map((filter) => {
        const id = `${idPrefix}-${filter.columnId}`;
        return (
          <div className="canvas-dashboard__filter" key={filter.columnId}>
            <label className="canvas-dashboard__filter-label" htmlFor={id}>
              {filter.label}
            </label>
            <OctantSelectField
              id={id}
              onValueChange={(value) =>
                setChoice((current) => ({
                  ...current,
                  [filter.columnId]: value === ALL ? undefined : value,
                }))
              }
              options={[
                { id: ALL, label: "All" },
                ...filter.values.map((value) => ({ id: value, label: value })),
              ]}
              value={choice[filter.columnId] ?? ALL}
            />
          </div>
        );
      })}
    </div>
  );
  return (
    <DashboardFilterContext.Provider value={view}>{children(bar)}</DashboardFilterContext.Provider>
  );
}

/**
 * Under a cell the filters do not reach, while something is picked: a block
 * that does not draw from the filtered sheet says so, rather than seeming to
 * agree with the filtered charts beside it.
 */
export function DashboardFilterNote({ block }: { readonly block: CanvasBlock }) {
  const view = useDashboardFilter();
  if (view?.keepRow === undefined) return null;
  if (canvasSameSheet(canvasBlockSheetRef(block), view.sheet)) return null;
  return <p className="canvas-dashboard__filter-note">The filters do not apply here.</p>;
}
