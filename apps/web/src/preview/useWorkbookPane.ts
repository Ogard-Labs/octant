import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import type { WorkbookFrozenPane } from "@octant/contracts/previews";

interface PaneLayout {
  readonly rows: number;
  readonly rowHeight: number;
  readonly left: readonly number[];
  readonly paddingLeft: number;
  readonly paddingTop: number;
  readonly notice?: string;
}

const scrolling: PaneLayout = { rows: 0, rowHeight: 0, left: [], paddingLeft: 0, paddingTop: 0 };
const noFreeze = { rows: 0, columns: 0 };

function measure(
  panel: HTMLElement,
  header: HTMLTableRowElement,
  pane: Exclude<WorkbookFrozenPane, "unsupported">,
): PaneLayout {
  // Labels and data share a single-line height. Check available space before
  // adding anything to the virtual range, even for a very large split.
  const rowHeight = header.getBoundingClientRect().height;
  const gutter = header.cells[0]?.getBoundingClientRect().width ?? 0;
  if (!rowHeight || !gutter) return scrolling;
  const rows = (pane.rows + 2) * rowHeight <= panel.clientHeight ? pane.rows : 0;
  const left: number[] = [];
  let width = gutter;
  for (let i = 1; i <= pane.columns; i++) {
    left.push(width);
    width += header.cells[i]?.getBoundingClientRect().width ?? 0;
  }
  // Keep at least half of the data area available for horizontal scrolling.
  if (
    Math.max(width, panel.scrollWidth) > panel.clientWidth &&
    width - gutter > (panel.clientWidth - gutter) / 2
  ) {
    left.length = 0;
    width = gutter;
  }
  const hidden =
    rows < pane.rows
      ? left.length < pane.columns
        ? "rows and columns"
        : "rows"
      : left.length < pane.columns
        ? "columns"
        : undefined;
  return {
    rows,
    rowHeight,
    left,
    paddingLeft: width,
    paddingTop: (rows + 1) * rowHeight,
    ...(hidden ? { notice: "Frozen " + hidden + " need more space." } : {}),
  };
}

export function useWorkbookPane(
  panelRef: RefObject<HTMLDivElement | null>,
  sheet: string | undefined,
  pane: WorkbookFrozenPane | undefined,
  rows: number,
  columns: number,
) {
  const [layout, setLayout] = useState(scrolling);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const header = panel?.querySelector<HTMLTableRowElement>("thead tr");
    if (!panel || !header) {
      setLayout(scrolling);
      return;
    }
    // A refreshed workbook can add or remove a pane. Keep measuring the
    // header in either case so distant virtual rows retain their offsets.
    const supported =
      pane && pane !== "unsupported" && pane.rows <= rows && pane.columns <= columns
        ? pane
        : undefined;
    const update = () => {
      const measured = measure(panel, header, supported ?? noFreeze);
      setLayout(
        pane && !supported
          ? { ...measured, notice: "This sheet’s pane layout is unavailable." }
          : measured,
      );
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    // Auto-sized columns can change when a different row window mounts.
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    observer.observe(header);
    for (const cell of Array.from(header.cells).slice(0, (supported?.columns ?? 0) + 1)) {
      observer.observe(cell);
    }
    return () => observer.disconnect();
  }, [panelRef, sheet, pane, rows, columns]);
  const previous = useRef(layout);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = layout;
    // Only a changed pane can cover an existing focus here. In particular,
    // never pull a reader back when scrolling mounts another set of rows.
    if (before.rows === layout.rows && before.left.length === layout.left.length) return;
    const panel = panelRef.current;
    const cell = panel?.querySelector<HTMLElement>("[data-cell-coord]:focus");
    if (panel && cell) revealWorkbookCell(panel, cell, layout);
  }, [layout, panelRef]);
  return layout;
}

/** Reveal only the moving axes. Scrolling a sticky target into view directly
 * can move the other cells behind it or scroll a containing workspace pane. */
export function revealWorkbookCell(panel: HTMLElement, cell: HTMLElement, layout: PaneLayout) {
  const bounds = panel.getBoundingClientRect();
  const rect = cell.getBoundingClientRect();
  if (!cell.hasAttribute("data-frozen-row")) {
    const top = bounds.top + layout.paddingTop;
    if (rect.top < top) panel.scrollTop += rect.top - top;
    else if (rect.bottom > bounds.top + panel.clientHeight)
      panel.scrollTop += rect.bottom - bounds.top - panel.clientHeight;
  }
  if (!cell.hasAttribute("data-frozen-column")) {
    const left = bounds.left + layout.paddingLeft;
    if (rect.left < left || rect.width > panel.clientWidth - layout.paddingLeft)
      panel.scrollLeft += rect.left - left;
    else if (rect.right > bounds.left + panel.clientWidth)
      panel.scrollLeft += rect.right - bounds.left - panel.clientWidth;
  }
}
