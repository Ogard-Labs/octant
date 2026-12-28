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

/** A short caption from the inert preview. Never feed row markup to a web view. */
export function artifactCaption(
  entry: Pick<ArtifactLibraryEntry, "kind" | "title" | "projectName" | "tags" | "preview">,
) {
  const [kind, icon] = kinds[entry.kind];
  const lines = (entry.preview?.markup ?? "").matchAll(/<text\b[^>]*>([^<]+)<\/text>/gu);
  let excerpt: string | undefined;
  for (const match of lines) {
    const text = match[1]
      ?.trim()
      .replaceAll("&amp;", "&")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&quot;", '"')
      .replaceAll("&apos;", "'");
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
