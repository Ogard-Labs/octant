import { useId, useMemo, useRef, useState } from "react";
import type { CanvasBlock, CanvasMetricBlock, CanvasTableBlock } from "@octant/contracts/canvas";
import type { CanvasChartDrill } from "@octant/domain/canvas-chart-drill";
import {
  canvasSheetReadingRows,
  resolveCanvasMetricFromSpreadsheet,
  resolveCanvasTableFromSpreadsheet,
} from "@octant/domain/canvas-sheet-readings";
import { OctantButton } from "../../ui/base/OctantButton";
import { ChartDrillTable } from "./ChartDrillTable";
import { DataBlocks } from "./DataBlocks";
import { TableBlock, type TableRowComments } from "./TableBlock";

/**
 * A metric drawn from a sheet: its value read from the sheet as it computes
 * now, and the rows behind it, which the reader opens under the tile. Both
 * are the reader's view; nothing here changes the sheet.
 */
export function SheetMetric({
  block,
  allBlocks,
}: {
  readonly block: CanvasMetricBlock;
  readonly allBlocks: ReadonlyArray<CanvasBlock>;
}) {
  const resolved = useMemo(
    () => resolveCanvasMetricFromSpreadsheet(block, allBlocks),
    [block, allBlocks],
  );
  const drill = useMemo(() => canvasSheetReadingRows(block, allBlocks), [block, allBlocks]);
  // The tile fills what its row of tiles leaves above Show rows, so the
  // button and the rows it opens stay inside the block.
  return (
    <div className="canvas-sheet-metric">
      <DataBlocks block={resolved} />
      {drill === undefined ? null : <ReadingRows drill={drill} />}
    </div>
  );
}

/**
 * A table drawn from a sheet: its columns and rows read from the sheet's
 * range as it computes now, each row keeping the sheet row's id so a comment
 * stays on it, and the rows behind it with every column of the sheet.
 */
export function SheetTable({
  block,
  allBlocks,
  rowComments,
}: {
  readonly block: CanvasTableBlock;
  readonly allBlocks: ReadonlyArray<CanvasBlock>;
  readonly rowComments?: TableRowComments | undefined;
}) {
  const resolved = useMemo(
    () => resolveCanvasTableFromSpreadsheet(block, allBlocks),
    [block, allBlocks],
  );
  const drill = useMemo(() => canvasSheetReadingRows(block, allBlocks), [block, allBlocks]);
  return (
    <>
      <TableBlock block={resolved} {...(rowComments === undefined ? {} : { rowComments })} />
      {drill === undefined ? null : <ReadingRows drill={drill} />}
    </>
  );
}

/**
 * A shared metric's or table's rows, as the snapshot carries them: the viewer
 * opens them and computes nothing.
 */
export function SharedReadingRows({
  label,
  rows,
}: {
  readonly label: string;
  readonly rows: Omit<CanvasChartDrill, "category">;
}) {
  return <ReadingRows drill={{ ...rows, category: label }} />;
}

/**
 * Show rows opens the rows behind a reading under it, each by its number on
 * the sheet; the button stays in place and its Close hands focus back to it.
 */
function ReadingRows({ drill }: { readonly drill: CanvasChartDrill }) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const rowsId = useId();
  const count = `${String(drill.rows.length)} ${drill.rows.length === 1 ? "row" : "rows"}`;
  return (
    <div className="canvas-sheet-reading" data-open={open ? "true" : undefined}>
      <OctantButton
        aria-controls={open ? rowsId : undefined}
        aria-expanded={open}
        className="canvas-sheet-reading__toggle"
        onClick={() => setOpen((was) => !was)}
        ref={toggle}
        size="sm"
        type="button"
        variant="ghost"
      >
        {open ? "Hide rows" : `Show ${count}`}
      </OctantButton>
      {open ? (
        <div id={rowsId}>
          <ChartDrillTable
            drill={drill}
            onClose={() => {
              setOpen(false);
              toggle.current?.focus();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
