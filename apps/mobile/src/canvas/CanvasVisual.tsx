import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import type {
  CanvasChartBlock,
  CanvasDiagramBlock,
  CanvasMapBlock,
} from "@octant/contracts/canvas";
import { formatCanvasChartReading } from "@octant/domain/canvas-chart-readings";
import { radii, space, typography, useTheme } from "../../design-system";
import { spokenLocale, t } from "../language/translate";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { CanvasDataTable } from "./CanvasDataTable";
import { CanvasDrawingImage } from "./CanvasDrawingImage";
import { CanvasPicture } from "./CanvasFullScreen";
import { canvasDrawing } from "./canvasDrawing";

interface Props {
  readonly block: CanvasChartBlock | CanvasDiagramBlock | CanvasMapBlock;
  readonly brand?: Readonly<Record<string, string>> | undefined;
  readonly artifactTitle: string;
}

/** Text and data stay available independently of whether this device can draw the preview. */
export function CanvasVisual({ block, artifactTitle, brand }: Props) {
  const { colors, scheme } = useTheme();
  const [failed, setFailed] = useState(false);
  const picture = useMemo(() => {
    try {
      return canvasDrawing(block, colors, scheme, brand);
    } catch {
      return undefined;
    }
  }, [block, colors, scheme, brand]);
  const title =
    block.kind === "diagram"
      ? t("Diagram")
      : (block.title ?? (block.kind === "map" ? t("Map") : t("Chart")));
  return (
    <ListSection title={title}>
      {block.kind !== "diagram" && block.subtitle !== undefined ? (
        <ListNote text={block.subtitle} tone={colors.textSecondary} />
      ) : null}
      {picture === undefined || failed ? (
        <ListNote
          text={t`Preview unavailable. On your computer, open Artifacts → ${artifactTitle} → ${title}.`}
          tone={colors.textSecondary}
        />
      ) : (
        <>
          <CanvasPicture
            blockId={block.blockId}
            title={title}
            width={picture.width}
            height={picture.height}
            draw={() => <CanvasDrawingImage uri={picture.uri} onError={() => setFailed(true)} />}
          />
        </>
      )}
      {block.kind === "chart" ? (
        <>
          {(block.referenceLines ?? []).map((line, index) => (
            <ListRow
              key={index}
              label={line.label}
              value={formatCanvasChartReading(line.value, block, spokenLocale())}
            />
          ))}
          <View style={styles.readings}>
            {picture?.legend?.length && !failed ? (
              <View style={styles.legend}>
                {picture.legend.map((item, index) => (
                  <View key={index} style={styles.entry}>
                    <View style={[styles.swatch, { backgroundColor: item.color }]} />
                    <Text style={[styles.label, { color: colors.textPrimary }]}>{item.label}</Text>
                  </View>
                ))}
              </View>
            ) : null}
            <ChartReadings block={block} title={title} />
          </View>
        </>
      ) : block.kind === "diagram" ? (
        <DiagramReading block={block} />
      ) : (
        <MapReading block={block} />
      )}
    </ListSection>
  );
}

function ChartReadings({
  block,
  title,
}: {
  readonly block: CanvasChartBlock;
  readonly title: string;
}) {
  if (block.chartType === "sankey") {
    const links = block.links ?? [];
    return (
      <CanvasDataTable
        dataOnly
        id={block.blockId}
        title={title}
        count={links.length}
        columns={[t("From"), t("To"), t("Value")]}
        row={(index) => {
          const item = links[index];
          return item === undefined ? [] : [item.source, item.target, String(item.value)];
        }}
      />
    );
  }
  const rows = block.series.flatMap((series) =>
    series.points.map((point) => ({ label: series.label, point })),
  );
  const withNote = rows.some(({ point }) => point.note !== undefined);
  const withTarget = rows.some(({ point }) => point.target !== undefined);
  const withBands = rows.some(({ point }) => point.bands !== undefined);
  const withTotal = rows.some(({ point }) => point.total === true);
  const withUnit = block.unit !== undefined || block.format !== undefined;
  return (
    <CanvasDataTable
      dataOnly
      id={block.blockId}
      title={title}
      count={rows.length}
      columns={[
        t("Series"),
        t("Category"),
        t("Value"),
        ...(withUnit ? [t("Reading")] : []),
        ...(withNote ? [t("Note")] : []),
        ...(withTarget ? [t("Target")] : []),
        ...(withBands ? [t("Bands")] : []),
        ...(withTotal ? [t("Total")] : []),
      ]}
      row={(index) => {
        const row = rows[index];
        if (row === undefined) return [];
        const point = row.point;
        return [
          row.label,
          String(point.x),
          String(point.y),
          ...(withUnit ? [formatCanvasChartReading(point.y, block, spokenLocale())] : []),
          ...(withNote ? [point.note ?? "—"] : []),
          ...(withTarget ? [point.target === undefined ? "—" : String(point.target)] : []),
          ...(withBands ? [point.bands?.join(", ") ?? "—"] : []),
          ...(withTotal ? [point.total ? t("Yes") : t("No")] : []),
        ];
      }}
    />
  );
}

function DiagramReading({ block }: { readonly block: CanvasDiagramBlock }) {
  const names = new Map(block.nodes.map((node) => [node.nodeId, node.label]));
  const rows = [
    ...block.nodes.map((node) => [node.label, node.detail ?? "—"]),
    ...block.edges.map((edge) => [
      `${names.get(edge.source) ?? edge.source} → ${names.get(edge.target) ?? edge.target}`,
      edge.label ?? "—",
    ]),
  ];
  return (
    <CanvasDataTable
      dataOnly
      id={block.blockId}
      title={t("Diagram")}
      count={rows.length}
      columns={[t("Nodes and connections"), t("Details")]}
      row={(index) => rows[index] ?? []}
    />
  );
}

function MapReading({ block }: { readonly block: CanvasMapBlock }) {
  const { colors } = useTheme();
  const coords =
    block.center === undefined
      ? undefined
      : `${block.center.lat.toFixed(4)}, ${block.center.lng.toFixed(4)}${block.zoom === undefined ? "" : t` · zoom ${String(block.zoom)}`}`;
  return (
    <>
      <ListNote
        text={t("Coordinates and routes · No map tiles loaded")}
        tone={colors.textSecondary}
      />
      {coords === undefined ? null : (
        <ListRow icon="globe-outline" label={t("Center")} value={coords} />
      )}
      {block.markers.map((marker, index) => (
        <ListRow
          detail={[marker.note, `${marker.lat.toFixed(4)}, ${marker.lng.toFixed(4)}`]
            .filter(Boolean)
            .join(" · ")}
          icon="pin-outline"
          key={marker.markerId}
          label={marker.label}
          last={index === block.markers.length - 1 && (block.routes?.length ?? 0) === 0}
        />
      ))}
      {(block.routes ?? []).map((route, index, arr) => (
        <ListRow
          detail={[route.distanceLabel, route.durationLabel].filter(Boolean).join(" · ")}
          icon="arrow-forward"
          key={route.routeId}
          label={route.label ?? t`Route ${String(index + 1)}`}
          last={index === arr.length - 1}
        />
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  readings: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    justifyContent: "space-between",
    paddingVertical: space.xs,
  },
  legend: {
    padding: space.sm,
    flexDirection: "row",
    gap: space.sm,
    flexWrap: "wrap",
    flexShrink: 1,
  },
  entry: { flexDirection: "row", alignItems: "center", gap: space.xs, maxWidth: "100%" },
  swatch: { width: 10, height: 10, borderRadius: radii.xs },
  label: { ...typography.caption, flexShrink: 1 },
});
