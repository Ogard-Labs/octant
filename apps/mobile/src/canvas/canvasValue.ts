import type { CanvasMetricBlock } from "@octant/contracts/canvas";
import { formatCanvasNumberWithUnit } from "@octant/domain/canvas-number-format";
import { spokenLocale, t } from "../language/translate";

export function formatScalar(value: string | number | boolean | null): string {
  if (value === null) return "—";
  if (typeof value === "boolean") return value ? t("Yes") : t("No");
  return String(value);
}

/** Use the same units and precision in a tile, a document and its change summary. */
export function metricValue(block: CanvasMetricBlock): string {
  if (typeof block.value === "number")
    return formatCanvasNumberWithUnit(block.value, block.unit, block.format, spokenLocale());
  const text = formatScalar(block.value);
  return block.value === null || !block.unit ? text : `${text} ${block.unit}`;
}
