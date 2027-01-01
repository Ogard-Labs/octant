import type { ArtifactKind } from "@octant/contracts/artifact-library";
import type { ArtifactOutputFormat } from "@octant/contracts/artifact-rules";
import { MAX_ARTIFACT_BUNDLE_BYTES } from "@octant/contracts/artifact-mirror";
import type { CanvasVersion } from "@octant/contracts/canvas";
import { CANVAS_HTML_FILE_MAX_BYTES } from "@octant/contracts/canvas-export";
import { isCanvasShareSafeText } from "@octant/contracts/canvas-share";
import {
  artifactKindForBlocks,
  canvasShareActiveBlocks,
  defaultWorkspaceFrameTheme,
} from "@octant/domain";
import { buildArtifactBundle } from "./artifactBundle";
import { renderCanvasEditableExport } from "./canvasEditableExport";
import { renderArtifactHtml, renderArtifactMarkdown } from "./artifactDocumentRender";
import type { CanvasExportPictureFrame, CanvasExportRenderer } from "./canvasPreviewRenderer";
import { renderCanvasDesignExportFrames } from "./canvasDesignPage";

export type ArtifactContents =
  | Uint8Array
  | {
      readonly size: number;
      readonly sha256: string;
      readonly body: ReadableStream<Uint8Array>;
    };

export interface ArtifactSource {
  readonly id: string;
  readonly version: string;
  readonly sequence: number;
  readonly createdAt: string;
  readonly title: string;
  readonly kind: ArtifactKind;
  readonly projectId: string | null;
  readonly originalExtension?: string;
  readonly authorized: () => boolean;
  readonly render: (
    format: Exclude<ArtifactOutputFormat, "auto">,
    online: boolean,
  ) => Promise<ArtifactContents | undefined>;
}

const proseKinds = new Set([
  "heading",
  "rich-text",
  "callout",
  "citation",
  "link",
  "metric",
  "code-excerpt",
  "pseudocode",
  "table",
  "key-value",
  "summary",
  "divider",
]);

export function canvasArtifactSource(
  version: CanvasVersion,
  createdAt: string,
  authorized: () => boolean,
  renderer: CanvasExportRenderer,
): ArtifactSource {
  const { definition } = version;
  const blocks = canvasShareActiveBlocks(definition);
  const kind = artifactKindForBlocks(blocks);
  return {
    id: version.canvasId,
    version: version.versionId,
    sequence: version.sequence,
    kind,
    projectId: definition.provenance.projectId,
    createdAt,
    authorized,
    title: isCanvasShareSafeText(definition.title) ? definition.title : "Artifact",
    async render(format) {
      if (
        !authorized() ||
        !blocks.length ||
        blocks.some((b) => b.kind === "design" && b.runsScript)
      )
        return undefined;
      switch (format) {
        case "original":
          return undefined;
        case "bundle": {
          if (definition.provenance.projectId === null) return undefined;
          const text = buildArtifactBundle(version).bundle;
          return Buffer.byteLength(text) <= MAX_ARTIFACT_BUNDLE_BYTES && isCanvasShareSafeText(text)
            ? Buffer.from(text)
            : undefined;
        }
        case "markdown":
        case "html": {
          const result = (format === "markdown" ? renderArtifactMarkdown : renderArtifactHtml)({
            ...definition,
            blocks,
          });
          return result.kind === "rendered" ? Buffer.from(result.body) : undefined;
        }
        case "pdf":
        case "png": {
          // No interactive scripts, remote assets or arbitrary design references.
          if (
            !isCanvasShareSafeText(JSON.stringify(definition)) ||
            blocks.some((b) => b.kind === "image" || b.kind === "video" || b.kind === "deck")
          )
            return undefined;
          const designs = blocks.filter((b) => b.kind === "design");
          const frames: CanvasExportPictureFrame[] = [];
          if (designs.length) {
            if (designs.length !== blocks.length) return undefined;
            for (const design of designs) {
              if (design.assets?.length || design.fonts?.length) return undefined;
              const pages = renderCanvasDesignExportFrames(
                design,
                defaultWorkspaceFrameTheme("light"),
              );
              if (!pages) return undefined;
              for (const page of pages) {
                if (page.sandbox !== "" || !page.width) return undefined;
                frames.push({ ...page, width: page.width });
              }
            }
            if (!frames.length || (format === "png" && frames.length !== 1)) return undefined;
          }
          if (!(await renderer.available()) || !authorized()) return undefined;
          const result = await renderer.renderPictures({
            format,
            theme: "light",
            subject: frames.length
              ? { kind: "frames", frames }
              : { kind: "document", definition: { ...definition, blocks } },
          });
          if (result.kind !== "rendered" || result.files.length !== 1) return undefined;
          const bytes = result.files[0];
          return bytes && bytes.byteLength <= CANVAS_HTML_FILE_MAX_BYTES ? bytes : undefined;
        }
        default: {
          if (format === "docx" && blocks.some((b) => !proseKinds.has(b.kind))) return undefined;
          if (format === "xlsx" || format === "csv") {
            const workbook = blocks.filter((b) => b.kind === "spreadsheet");
            if (workbook.length !== 1 || (format === "csv" && workbook[0]?.sheets.length !== 1))
              return undefined;
          }
          if (format === "pptx" && blocks.filter((b) => b.kind === "deck").length !== 1)
            return undefined;
          const rendered = renderCanvasEditableExport(version, format, {});
          return rendered.kind === "rendered" ? rendered.bytes : undefined;
        }
      }
    },
  };
}
