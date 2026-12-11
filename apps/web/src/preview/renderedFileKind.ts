import type { PreviewableImageMediaType } from "@octant/contracts";

export type PreviewableTextFileKind = "markdown" | "html" | "svg";

/**
 * Classifies text-backed files that offer a rendered preview alongside source.
 * Binary images are classified server-side from magic bytes rather than by
 * filename extension.
 */
export function previewableTextFileKind(filePath: string): PreviewableTextFileKind | undefined {
  const dot = filePath.lastIndexOf(".");
  if (dot <= 0 || dot === filePath.length - 1) return undefined;
  switch (filePath.slice(dot + 1).toLowerCase()) {
    case "md":
    case "markdown":
      return "markdown";
    case "html":
    case "htm":
      return "html";
    case "svg":
      return "svg";
    default:
      return undefined;
  }
}

/**
 * Policy placed in every sandboxed HTML preview document. Combined with
 * `<iframe sandbox="">` (no scripts, no same-origin, no forms, no popups, no
 * top-navigation), this also prevents external network requests from untrusted
 * HTML files while preserving inline styles and embedded data URLs.
 */
export const HTML_PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";

const CSP_META_TAG = `<meta http-equiv="Content-Security-Policy" content="${HTML_PREVIEW_CSP}">`;

/**
 * Wraps or prepends the strict CSP `<meta>` into an untrusted HTML document
 * without stripping or mutating its visible markup.
 */
export function sandboxedHtmlSrcDoc(html: string): string {
  const headOpen = /<head(?:\s[^>]*)?>/i.exec(html);
  if (headOpen !== null) {
    const at = headOpen.index + headOpen[0].length;
    return `${html.slice(0, at)}${CSP_META_TAG}${html.slice(at)}`;
  }
  const htmlOpen = /<html(?:\s[^>]*)?>/i.exec(html);
  if (htmlOpen !== null) {
    const at = htmlOpen.index + htmlOpen[0].length;
    return `${html.slice(0, at)}<head>${CSP_META_TAG}</head>${html.slice(at)}`;
  }
  const doctype = /<!doctype[^>]*>/i.exec(html);
  if (doctype !== null) {
    const at = doctype.index + doctype[0].length;
    return `${html.slice(0, at)}${CSP_META_TAG}${html.slice(at)}`;
  }
  return `${CSP_META_TAG}${html}`;
}

const BASE64_CHUNK_BYTES = 32_768;

/** Encodes bounded binary bytes to base64 in chunks so large images never overflow the call stack. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.byteLength; offset += BASE64_CHUNK_BYTES) {
    const slice = bytes.subarray(offset, offset + BASE64_CHUNK_BYTES);
    let chunk = "";
    for (let index = 0; index < slice.byteLength; index += 1) {
      chunk += String.fromCharCode(slice[index] ?? 0);
    }
    binary += chunk;
  }
  return btoa(binary);
}

/** Builds a safe renderer-local `data:image/...;base64,...` URL from verified image bytes. */
export function imageDataUrl(mediaType: PreviewableImageMediaType, bytes: Uint8Array): string {
  return `data:${mediaType};base64,${bytesToBase64(bytes)}`;
}

/**
 * Encodes SVG text as a `data:image/svg+xml;base64,...` URL for `<img>`.
 * Rendering SVG through `<img>` forbids script execution and external loads
 * without injecting untrusted SVG markup into the document DOM.
 */
export function svgDataUrl(svgText: string): string {
  return imageDataUrl("image/svg+xml", new TextEncoder().encode(svgText));
}
