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
  // Whole pixels, each edge from the one before it. A fractional edge snaps on
  // its own and left a gap where the scrolling text showed between two columns.
  const left: number[] = [];
  let width = Math.floor(gutter);
  for (let i = 1; i <= pane.columns; i++) {
    left.push(width);
    width = Math.floor(width + (header.cells[i]?.getBoundingClientRect().width ?? 0));
  }
  // Keep at least half of the data area available for horizontal scrolling.
  if (
    Math.max(width, panel.scrollWidth) > panel.clientWidth &&
    width - gutter > (panel.clientWidth - gutter) / 2
  ) {
    left.length = 0;
    width = Math.floor(gutter);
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
          ? { ...measured, notice: "This sheet's pane layout is unavailable." }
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
  // A resize can move both the cell and the frozen edge before the observer
  // runs. Remember visibility in the previous layout, including free scrolls
  // that leave focus on an offscreen cell in the virtual range.
  const visibleFocus = useRef<HTMLElement | undefined>(undefined);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const cell = visibleFocus.current;
    if (cell && cell === panel.ownerDocument.activeElement && panel.contains(cell)) {
      revealWorkbookCell(panel, cell, layout);
    }
    const remember = () => {
      const focused = panel.ownerDocument.activeElement;
      visibleFocus.current = undefined;
      if (!(focused instanceof HTMLElement) || !focused.hasAttribute("data-cell-coord")) return;
      if (!panel.contains(focused)) return;
      const bounds = panel.getBoundingClientRect();
      const rect = focused.getBoundingClientRect();
      const top = focused.hasAttribute("data-frozen-row") ? 0 : layout.paddingTop;
      const left =
        bounds.left + (focused.hasAttribute("data-frozen-column") ? 0 : layout.paddingLeft);
      // Preserve the leading edge of oversized cells without snapping back
      // after a partial scroll.
      if (
        rect.top >= bounds.top + top &&
        (rect.top === bounds.top + top || rect.bottom <= bounds.top + panel.clientHeight) &&
        rect.left >= left &&
        (rect.left === left || rect.right <= bounds.left + panel.clientWidth)
      ) {
        visibleFocus.current = focused;
      }
    };
    remember();
    panel.addEventListener("focusin", remember);
    panel.addEventListener("scroll", remember, { capture: true, passive: true });
    return () => {
      panel.removeEventListener("focusin", remember);
      panel.removeEventListener("scroll", remember, true);
    };
  }, [layout, panelRef, sheet]);
  return { layout, visibleFocus };
}

/** Reveal only the moving axes. Scrolling a sticky target into view directly
 * can move the other cells behind it or scroll a containing workspace pane. */
export function revealWorkbookCell(panel: HTMLElement, cell: HTMLElement, layout: PaneLayout) {
  const bounds = panel.getBoundingClientRect();
  const rect = cell.getBoundingClientRect();
  if (!cell.hasAttribute("data-frozen-row")) {
    const top = bounds.top + layout.paddingTop;
    if (rect.top < top || rect.height > panel.clientHeight - layout.paddingTop)
      panel.scrollTop += rect.top - top;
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
