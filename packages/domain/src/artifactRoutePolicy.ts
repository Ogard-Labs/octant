import type { ArtifactKind } from "@octant/contracts/artifact-library";
import type { ArtifactOutputFormat, ArtifactRoute } from "@octant/contracts/artifact-rules";

export const ARTIFACT_TYPE_FOLDERS: Readonly<Record<ArtifactKind, string>> = {
  document: "documents",
  spreadsheet: "spreadsheets",
  design: "designs",
  prototype: "prototypes",
  deck: "presentations",
  dashboard: "dashboards",
  diagram: "diagrams",
  chart: "charts",
  table: "tables",
  plan: "plans",
  code: "code",
  image: "images",
  video: "videos",
  mixed: "mixed",
};

type Filter = Pick<ArtifactRoute, "artifactId" | "kind" | "projectId" | "includeUnfiled">;

export function artifactRouteKey(filter: Filter): string {
  return JSON.stringify([filter.artifactId, filter.projectId, filter.kind]);
}

export function matchArtifactRoute<T extends Filter>(
  rules: ReadonlyArray<T>,
  source: { readonly id: string; readonly projectId: string | null; readonly kind: ArtifactKind },
): T | undefined {
  let best: T | undefined;
  let score = -1;
  for (const rule of rules) {
    if (
      (rule.artifactId && rule.artifactId !== source.id) ||
      (rule.projectId && rule.projectId !== source.projectId) ||
      (rule.kind && rule.kind !== source.kind) ||
      (!rule.includeUnfiled && source.projectId === null)
    )
      continue;
    const rank = rule.artifactId ? 4 : (rule.projectId ? 2 : 0) + (rule.kind ? 1 : 0);
    if (rank > score) {
      score = rank;
      best = rule;
    }
  }
  return best;
}

const reserved = /^(?:con|nul|aux|prn|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu;
const unsafe = /[\p{Cc}\p{Cf}<>:"/\\|?*{}]/gu;
function plain(segment: string): boolean {
  return (
    segment.length > 0 &&
    segment.length <= 128 &&
    segment === segment.normalize("NFC") &&
    segment.trim() === segment &&
    !/^[.-]|[. ]$/u.test(segment) &&
    !reserved.test(segment) &&
    segment.replace(unsafe, "") === segment
  );
}
export function validArtifactLayout(layout: string): boolean {
  return (
    layout === "" ||
    (layout.length <= 256 &&
      layout
        .split("/")
        .every((part) => plain(part.replaceAll(/\{(project|date|type)\}/gu, "sample"))))
  );
}

function clean(raw: string): string {
  const value = Array.from(
    raw
      .normalize("NFC")
      .replace(unsafe, "-")
      .replace(/^[\s.-]+/u, ""),
  )
    .slice(0, 48)
    .join("")
    .replace(/[.\s]+$/u, "");
  return plain(value) ? value : "untitled";
}
interface FolderFacts {
  readonly kind: ArtifactKind;
  readonly project?: string;
  readonly date: string;
}
export function artifactFolder(layout: string, source: FolderFacts): string {
  if (!validArtifactLayout(layout))
    throw new Error("Choose relative folders without reserved names.");
  const folder = layout
    .replaceAll("{type}", ARTIFACT_TYPE_FOLDERS[source.kind])
    .replaceAll("{project}", source.project ? clean(source.project) : "unfiled")
    .replaceAll("{date}", source.date);
  if (folder && !folder.split("/").every(plain)) throw new Error("Choose shorter folder names.");
  return folder;
}
export function artifactPath(
  input: FolderFacts & {
    readonly layout: string;
    readonly title: string;
    readonly suffix: string;
    readonly extension: string;
    readonly sequence?: number;
  },
): string {
  const folder = artifactFolder(input.layout, input);
  const version = input.sequence === undefined ? "" : "-v" + String(input.sequence);
  const file = clean(input.title) + "-" + input.suffix + version + "." + input.extension;
  if (!plain(file)) throw new Error("The artifact file name is unavailable.");
  return folder ? folder + "/" + file : file;
}
export function effectiveArtifactFormat(
  format: ArtifactOutputFormat,
  kind: ArtifactKind,
): Exclude<ArtifactOutputFormat, "auto"> | undefined {
  if (format !== "auto") return format;
  switch (kind) {
    case "document":
      return "docx";
    case "spreadsheet":
      return "xlsx";
    case "deck":
      return "pptx";
    case "plan":
    case "code":
      return "markdown";
    case "image":
    case "video":
      return "original";
    case "design":
    case "chart":
    case "diagram":
    case "table":
      return "pdf";
    default:
      return undefined;
  }
}
