import { type RefObject, useLayoutEffect, useState } from "react";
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
const unavailable = { ...scrolling, notice: "This sheet’s pane layout is unavailable." };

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
    if (
      !pane ||
      pane === "unsupported" ||
      !panel ||
      !header ||
      pane.rows > rows ||
      pane.columns > columns
    ) {
      setLayout(pane ? unavailable : scrolling);
      return;
    }
    const update = () => setLayout(measure(panel, header, pane));
    update();
    if (typeof ResizeObserver === "undefined") return;
    // Auto-sized columns can change when a different row window mounts.
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    observer.observe(header);
    for (const cell of Array.from(header.cells).slice(0, pane.columns + 1)) observer.observe(cell);
    return () => observer.disconnect();
  }, [panelRef, sheet, pane, rows, columns]);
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
