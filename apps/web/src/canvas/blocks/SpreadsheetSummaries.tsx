import type { CanvasScalar, CanvasSpreadsheetSheet } from "@octant/contracts/canvas";
import {
  spreadsheetSummaryTables,
  type SpreadsheetSummaryTable,
} from "@octant/domain/canvas-spreadsheet-summary";
import { useMemo } from "react";
import { OctantButton } from "../../ui/base/OctantButton";
import { formatSpreadsheetCell } from "../spreadsheetCellFormat";
import { isSpreadsheetNumericColumn } from "./spreadsheetLook";

/**
 * A sheet's summaries, drawn under it: each a small table of its groups and
 * the row over every group, recomputed from the sheet's rows as they stand.
 * The grid offers to remove one; paper and a still sheet draw them alone.
 */
export function SpreadsheetSummaries(props: {
  readonly sheet: CanvasSpreadsheetSheet;
  readonly onRemove?: (summaryId: string) => void;
}) {
  const tables = useMemo(() => spreadsheetSummaryTables(props.sheet), [props.sheet]);
  if (tables.length === 0) return null;
  return (
    <div className="canvas-spreadsheet__summaries" data-testid="canvas-spreadsheet-summaries">
      {tables.map((table) => (
        <section
          aria-label={table.title}
          className="canvas-spreadsheet__summary"
          key={table.summaryId}
        >
          <div className="canvas-spreadsheet__summary-head">
            <h4 className="canvas-spreadsheet__summary-title">{table.title}</h4>
            {props.onRemove === undefined ? null : (
              <OctantButton
                aria-label={`Remove the summary ${table.title}`}
                onClick={() => props.onRemove?.(table.summaryId)}
                size="sm"
                type="button"
                variant="ghost"
              >
                Remove
              </OctantButton>
            )}
          </div>
          <div className="canvas-spreadsheet__summary-scroll">
            <SummaryTable table={table} />
          </div>
        </section>
      ))}
    </div>
  );
}

function SummaryTable({ table }: { readonly table: SpreadsheetSummaryTable }) {
  const numeric = (index: number) => {
    const format = table.formats[index];
    return format !== undefined && isSpreadsheetNumericColumn(format);
  };
  const className = (index: number) =>
    numeric(index) ? "canvas-spreadsheet__cell--number" : undefined;
  const cell = (value: CanvasScalar, index: number) =>
    formatSpreadsheetCell(value, table.formats[index]);
  return (
    <table className="canvas-spreadsheet__summary-table">
      <thead>
        <tr>
          {table.columns.map((heading, index) => (
            <th className={className(index)} key={`${String(index)}-${heading}`} scope="col">
              {heading}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row, rowIndex) => (
          <tr key={String(rowIndex)}>
            {row.map((value, index) =>
              index === 0 ? (
                <th className={className(index)} key={String(index)} scope="row">
                  {cell(value, index)}
                </th>
              ) : (
                <td className={className(index)} key={String(index)}>
                  {cell(value, index)}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          {table.total.map((value, index) =>
            index === 0 ? (
              <th className={className(index)} key={String(index)} scope="row">
                {cell(value, index)}
              </th>
            ) : (
              <td className={className(index)} key={String(index)}>
                {cell(value, index)}
              </td>
            ),
          )}
        </tr>
      </tfoot>
    </table>
  );
}
