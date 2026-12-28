import { StyleSheet, View } from "react-native";
import type { CanvasBlock, CanvasMetricBlock, CanvasStatusBlock } from "@octant/contracts/canvas";
import {
  canvasReadingOrder,
  isCanvasDashboardCellKind,
} from "@octant/domain/canvas-dashboard-layout";
import { formatCanvasNumberWithUnit } from "@octant/domain/canvas-number-format";
import { radii, space, typography, useTheme } from "../../design-system";
import { spokenLocale, t } from "../language/translate";
import { Text } from "../ui/Text";

interface Panel {
  readonly block: CanvasBlock;
  readonly compact: boolean;
}

/** Keep the block id and layout event of each panel, including when the author placed
 * a chart ahead of its source. Render a dashboard's children only at their placement. */
export function dashboardPanels(blocks: readonly CanvasBlock[]): Panel[] {
  const cells = new Map<string, readonly CanvasBlock[]>();
  const placed = new Set<string>();
  const panels = blocks.filter(
    (block) => block.kind === "dashboard" || isCanvasDashboardCellKind(block.kind),
  );
  for (const item of canvasReadingOrder(panels)) {
    if (item.kind !== "dashboard") continue;
    cells.set(
      item.dashboard.blockId,
      item.cells.map((cell) => cell.block),
    );
    for (const cell of item.cells) placed.add(cell.block.blockId);
  }
  return blocks.flatMap((block) =>
    placed.has(block.blockId)
      ? []
      : [
          { block, compact: false },
          ...(cells.get(block.blockId) ?? []).map((child) => ({
            block: child,
            compact: child.kind === "metric" || child.kind === "status",
          })),
        ],
  );
}

export function DashboardTile({
  block,
}: {
  readonly block: CanvasMetricBlock | CanvasStatusBlock;
}) {
  const { colors } = useTheme();
  let ink = colors.textStrong;
  let caption: string | undefined;
  let value: string;
  if (block.kind === "metric") {
    const number = (n: number) =>
      formatCanvasNumberWithUnit(n, block.unit, block.format, spokenLocale());
    value =
      typeof block.value === "number"
        ? number(block.value)
        : block.value === null
          ? "—"
          : typeof block.value === "boolean"
            ? block.value
              ? t("Yes")
              : t("No")
            : block.value;
    const delta =
      block.delta === undefined ? undefined : (block.delta > 0 ? "+" : "") + number(block.delta);
    caption = [
      delta,
      block.caption,
      block.target === undefined ? undefined : t`Target ${number(block.target)}`,
    ]
      .filter(Boolean)
      .join(" · ");
  } else {
    value = block.value;
    if (block.tone === "success") ink = colors.success;
    else if (block.tone === "warning") ink = colors.warning;
    else if (block.tone === "danger") ink = colors.danger;
    else if (block.tone === "info") ink = colors.accent;
  }
  return (
    <View style={[styles.tile, { backgroundColor: colors.surface, borderColor: colors.hairline }]}>
      <Text style={[styles.label, { color: colors.textSecondary }]}>{block.label}</Text>
      <Text selectable style={[styles.value, { color: ink }]}>
        {value}
      </Text>
      {caption ? (
        <Text style={[styles.label, { color: colors.textSecondary }]}>{caption}</Text>
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  tile: {
    flexGrow: 1,
    gap: space.xs,
    padding: space.sm,
    borderColor: "transparent",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
  },
  value: { ...typography.title, fontVariant: ["tabular-nums"], fontWeight: "600" },
  label: { ...typography.caption },
});
