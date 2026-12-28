import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import type { ArtifactLibraryEntry } from "@octant/contracts/artifact-library";
import { space } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { ListRow } from "../ui/NativeChrome";
import { artifactCaption } from "./artifactResults";
import { CanvasDrawingImage } from "./CanvasDrawingImage";
import { canvasDrawingUri } from "./canvasDrawing";

interface Props {
  readonly entries: ReadonlyArray<ArtifactLibraryEntry>;
  readonly onOpen: (entry: ArtifactLibraryEntry) => void;
}

const WIDTH = 48;
const HEIGHT = 30;
// Keep the native image short even at a large text size. Each group shares
// one inert image. No player, document read or web view per row.
const ROWS_PER_IMAGE = 24;

export function ArtifactRows({ entries, onOpen }: Props) {
  const groups = useMemo(() => {
    const pages = [];
    for (let i = 0; i < entries.length; i += ROWS_PER_IMAGE) {
      pages.push(entries.slice(i, i + ROWS_PER_IMAGE));
    }
    return pages;
  }, [entries]);
  const thumbnails = entries.some((entry) => entry.preview !== undefined);
  return groups.map((page, index) => (
    <ArtifactGroup
      key={page.map((entry) => entry.currentVersionId).join(":")}
      entries={page}
      last={index === groups.length - 1}
      onOpen={onOpen}
      thumbnails={thumbnails}
    />
  ));
}

/** Only contract-checked, self-contained SVGs can reach this reader. Render
 * them as an image, never as page markup. The icon stays underneath as a
 * fallback, including when a preview would repeat private text. */
export function artifactPreviewImage(
  entries: ReadonlyArray<Pick<ArtifactLibraryEntry, "preview">>,
  centers: readonly number[],
) {
  let height = 0;
  const pictures: string[] = [];
  for (const [index, entry] of entries.entries()) {
    const markup = entry.preview?.markup;
    if (!markup) continue;
    const center = centers[index];
    if (center === undefined) return undefined;
    const top = Math.round(center - HEIGHT / 2);
    if (top < 0 || !Number.isFinite(top)) continue;
    const viewBox = /^<svg\b[^>]*\bviewBox="(0 0 [\d.]+ [\d.]+)"/u.exec(markup)?.[1];
    if (!viewBox || markup.includes("&#")) continue;
    const privateText = Array.from(markup.matchAll(/<text\b[^>]*>([^<]+)<\/text>/gu)).some(
      ([, value]) => value && formatScreenshotSafeLabel(value) !== value,
    );
    if (privateText) continue;
    const inset = `<svg y="${top}" width="${WIDTH}" height="${HEIGHT}" viewBox="${viewBox}" font-family="system-ui,sans-serif">`;
    pictures.push(markup.replace(/^<svg\b[^>]*>/u, inset));
    height = Math.max(height, top + HEIGHT);
  }
  if (height === 0) return undefined;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${height}" width="${WIDTH}" height="${height}">${pictures.join("")}</svg>`;
  return { height, uri: canvasDrawingUri(svg) };
}

function ArtifactGroup({
  entries,
  onOpen,
  last,
  thumbnails,
}: Props & { readonly last: boolean; readonly thumbnails: boolean }) {
  const [centers, setCenters] = useState<number[]>([]);
  const [failed, setFailed] = useState(false);
  const drawing = useMemo(
    () => (failed ? undefined : artifactPreviewImage(entries, centers)),
    [failed, entries, centers],
  );
  return (
    <View>
      {entries.map((entry, index) => {
        const { detail, icon } = artifactCaption(entry);
        const row = (
          <ListRow
            key={entry.canvasId}
            accessory="chevron"
            detail={formatScreenshotSafeLabel(detail)}
            detailLines={2}
            icon={icon}
            iconWidth={thumbnails ? WIDTH : undefined}
            label={formatScreenshotSafeLabel(entry.title)}
            last={last && index === entries.length - 1}
            onPress={() => onOpen(entry)}
            testID={`mobile-canvas-row-${entry.canvasId}`}
          />
        );
        if (!entry.preview) return row;
        return (
          <View
            key={entry.canvasId}
            onLayout={({ nativeEvent: { layout } }) => {
              const center = layout.y + layout.height / 2;
              setCenters((old) => {
                if (old[index] === center) return old;
                const next = old.slice();
                next[index] = center;
                return next;
              });
            }}
          >
            {row}
          </View>
        );
      })}
      {drawing && (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.pictures, { height: drawing.height }]}
        >
          <CanvasDrawingImage decorative uri={drawing.uri} onError={() => setFailed(true)} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pictures: { position: "absolute", left: space.md, top: 0, width: WIDTH },
});
