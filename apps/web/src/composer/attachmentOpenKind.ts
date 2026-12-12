import { fileKindForExtension } from "../lib/fileKindForExtension";

/**
 * How an attachment chip opens what it names: a picture or a video in the
 * viewer, text and code in the text preview, a PDF and anything else in the
 * window that says what this client can do with it.
 */
export type AttachmentOpenKind = "picture" | "video" | "text" | "markdown" | "pdf" | "other";

// Pictures a browser draws itself. HEIC and TIFF are pictures to the person but
// not to the renderer, so they open as files.
const DRAWN_PICTURE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/svg+xml",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);
const TEXT_TYPES = new Set([
  "application/json",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
  "application/javascript",
  "application/typescript",
  "application/x-sh",
  "application/sql",
  "application/toml",
]);
const TEXT_EXTENSIONS = new Set(["log", "csv", "tsv", "ini", "conf", "env", "diff", "patch"]);
const VIDEO_EXTENSIONS = new Set(["mp4", "m4v", "mov", "webm"]);

export function attachmentOpenKind(
  name: string,
  mediaType: string | undefined,
): AttachmentOpenKind {
  const named = mediaType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  // A file whose type the browser could not name is recorded as a byte stream;
  // its name is all there is to go on.
  const type = named === "application/octet-stream" ? "" : named;
  const extension = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  const byName = fileKindForExtension(extension);
  if (DRAWN_PICTURE_TYPES.has(type) || (type === "" && byName === "image")) return "picture";
  if (type.startsWith("video/") || VIDEO_EXTENSIONS.has(extension)) return "video";
  if (type === "application/pdf" || extension === "pdf") return "pdf";
  if (extension === "md" || extension === "mdx" || type === "text/markdown") return "markdown";
  if (
    type.startsWith("text/") ||
    TEXT_TYPES.has(type) ||
    byName === "code" ||
    byName === "document" ||
    TEXT_EXTENSIONS.has(extension)
  ) {
    return "text";
  }
  return "other";
}
