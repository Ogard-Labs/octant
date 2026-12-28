import type {
  ArtifactLibraryEntry,
  ArtifactLibraryListing,
  ArtifactLibraryImageEntry,
  ArtifactLibraryVideoEntry,
} from "@octant/contracts/artifact-library";
import { t } from "../language/translate";
import type { MobileIconName } from "../ui/IconButton";

export type LibraryMedia =
  | { readonly kind: "image"; readonly item: ArtifactLibraryImageEntry }
  | { readonly kind: "video"; readonly item: ArtifactLibraryVideoEntry };

export function artifactCount(list: ArtifactLibraryListing) {
  const shown =
    list.entries.length +
    (list.claude?.length ?? 0) +
    (list.images?.length ?? 0) +
    (list.videos?.length ?? 0);
  const total =
    list.matchCount +
    (list.claudeMatchCount ?? list.claude?.length ?? 0) +
    (list.imageMatchCount ?? list.images?.length ?? 0) +
    (list.videoMatchCount ?? list.videos?.length ?? 0);
  return { shown, total, limited: list.truncated || total > shown };
}

const kinds: Record<ArtifactLibraryEntry["kind"], readonly [string, MobileIconName]> = {
  document: [t("Document"), "document-text-outline"],
  chart: [t("Chart"), "bar-chart-outline"],
  table: [t("Table"), "grid-outline"],
  spreadsheet: [t("Spreadsheet"), "grid-outline"],
  plan: [t("Plan"), "list-outline"],
  dashboard: [t("Dashboard"), "stats-chart-outline"],
  deck: [t("Slides"), "albums-outline"],
  image: [t("Image"), "image-outline"],
  code: [t("Code"), "code-slash-outline"],
  design: [t("Design"), "color-palette-outline"],
  prototype: [t("Prototype"), "phone-portrait-outline"],
  diagram: [t("Diagram"), "git-network-outline"],
  video: [t("Video"), "videocam-outline"],
  mixed: [t("Artifact"), "layers-outline"],
};

const xmlEntities: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
};

/** Keep a readable caption even when the thumbnail is unavailable. */
export function artifactCaption(
  entry: Pick<ArtifactLibraryEntry, "kind" | "title" | "projectName" | "tags" | "preview">,
) {
  const [kind, icon] = kinds[entry.kind];
  const lines = (entry.preview?.markup ?? "").matchAll(/<text\b[^>]*>([^<]+)<\/text>/gu);
  let excerpt: string | undefined;
  for (const match of lines) {
    // Decode only the entities in the original SVG text. A literal &lt; is written as &amp;lt;.
    const text = match[1]
      ?.trim()
      .replace(/&(?:amp|lt|gt|quot|apos);/gu, (entity) => xmlEntities[entity] ?? entity);
    if (text && text !== entry.title && text.length > 2) {
      excerpt = text;
      break;
    }
  }
  const detail = [kind, entry.projectName, entry.tags?.join(", "), excerpt]
    .filter(Boolean)
    .join(" · ");
  return { icon, detail };
}
