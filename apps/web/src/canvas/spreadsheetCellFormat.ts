import type { CanvasScalar, CanvasSpreadsheetColumn } from "@octant/contracts/canvas";
import { formatCanvasValue } from "./canvasRuntime";

const currencyFormatters = new Map<string, Intl.NumberFormat | null>();

function currencyFormatter(code: string): Intl.NumberFormat | null {
  const cached = currencyFormatters.get(code);
  if (cached !== undefined) return cached;
  try {
    const formatter = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: code,
      maximumFractionDigits: 2,
    });
    currencyFormatters.set(code, formatter);
    return formatter;
  } catch {
    currencyFormatters.set(code, null);
    return null;
  }
}

/**
 * A sheet's value as its column draws it: a percent or currency column by its
 * type, and any other number through the column's `format`, the same
 * vocabulary a table's columns use. The grid and a chart's drill table share it.
 */
export function formatSpreadsheetCell(
  value: CanvasScalar,
  column: CanvasSpreadsheetColumn | undefined,
): string {
  if (value === null) return "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") {
    if (column?.type === "percent") return `${(value * 100).toFixed(1)}%`;
    if (column?.type === "currency") {
      const code = column.currencyCode ?? "USD";
      const formatter = currencyFormatter(code);
      return formatter !== null
        ? formatter.format(value)
        : `${column.currencyCode ?? "$"} ${value.toLocaleString()}`;
    }
    if (column?.format !== undefined) return formatCanvasValue(value, column.format);
    return value.toLocaleString();
  }
  return value;
}
