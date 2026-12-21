import type { CanvasChartDrill } from "@octant/domain/canvas-chart-drill";
import { OctantButton } from "../../ui/base/OctantButton";
import { formatSpreadsheetCell } from "../spreadsheetCellFormat";

/**
 * The rows behind one category of a chart drawn from a sheet, under the
 * chart: the sheet's columns as the grid draws them, each row by its number
 * on the sheet. It is the reader's view and changes nothing; Close puts the
 * chart back as it was.
 */
export function ChartDrillTable({
  drill,
  onClose,
}: {
  readonly drill: CanvasChartDrill;
  readonly onClose: () => void;
}) {
  const caption = `${drill.category}: ${String(drill.rows.length)} ${
    drill.rows.length === 1 ? "row" : "rows"
  } on ${drill.sheetName}`;
  return (
    <section aria-label={`Rows behind ${drill.category}`} className="canvas-chart-drill">
      <div className="canvas-chart-drill__head">
        <p className="canvas-chart-drill__caption">{caption}</p>
        <OctantButton onClick={onClose} size="sm" type="button" variant="ghost">
          Close
        </OctantButton>
      </div>
      <div className="canvas-chart-drill__scroll">
        <table className="ds-table">
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">Row</span>
              </th>
              {drill.columns.map((column) => (
                <th key={String(column.id)} scope="col">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {drill.rows.map((row) => (
              <tr key={row.rowNumber}>
                <th className="canvas-chart-drill__row-number" scope="row">
                  {row.rowNumber}
                </th>
                {row.cells.map((cell, col) => (
                  <td key={String(drill.columns[col]?.id ?? col)}>
                    {formatSpreadsheetCell(cell, drill.columns[col])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
