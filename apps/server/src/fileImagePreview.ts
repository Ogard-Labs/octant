import { createHash } from "node:crypto";
import type { PreviewableImageMediaType, WindowId } from "@octant/contracts";
import {
  CodeContentStore,
  CodeContentStoreError,
  type CodeContentReference,
} from "./checkout/codeContentStore";

const MAX_CITED_HOST_CONTENT_ENTRIES = 64;
const MAX_CITED_HOST_CONTENT_BYTES = 32 * 1024 * 1024;

export type BinaryImageMediaType = Exclude<PreviewableImageMediaType, "image/svg+xml">;

/**
 * Classifies binary image bytes by magic header against a closed safe MIME
 * allowlist. Extension alone is never trusted for arbitrary binaries; `.ico`
 * additionally requires the `.ico` extension because its 4-byte header is short.
 */
export function sniffBinaryImageMediaType(
  bytes: Uint8Array,
  filePath: string,
): BinaryImageMediaType | undefined {
  if (bytes.byteLength < 3) return undefined;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (matchesBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  // JPEG: FF D8 FF
  if (matchesBytes(bytes, [0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }
  // GIF: GIF87a or GIF89a
  if (matchesAscii(bytes, "GIF87a") || matchesAscii(bytes, "GIF89a")) {
    return "image/gif";
  }
  // WebP: RIFF....WEBP
  if (bytes.byteLength >= 12 && matchesAscii(bytes, "RIFF") && matchesAscii(bytes, "WEBP", 8)) {
    return "image/webp";
  }
  // AVIF: ISO BMFF ftyp box naming avif or avis as major or compatible brand.
  if (isAvif(bytes)) {
    return "image/avif";
  }
  // ICO/CUR: 00 00 01 00 or 00 00 02 00 with .ico extension and valid count header.
  if (
    bytes.byteLength >= 6 &&
    filePath.toLowerCase().endsWith(".ico") &&
    (matchesBytes(bytes, [0x00, 0x00, 0x01, 0x00]) ||
      matchesBytes(bytes, [0x00, 0x00, 0x02, 0x00])) &&
    ((bytes[4] ?? 0) !== 0 || (bytes[5] ?? 0) !== 0)
  ) {
    return "image/x-icon";
  }
  return undefined;
}

function matchesBytes(bytes: Uint8Array, prefix: ReadonlyArray<number>, offset = 0): boolean {
  if (bytes.byteLength < offset + prefix.length) return false;
  for (let index = 0; index < prefix.length; index += 1) {
    if (bytes[offset + index] !== prefix[index]) return false;
  }
  return true;
}

function matchesAscii(bytes: Uint8Array, prefix: string, offset = 0): boolean {
  if (bytes.byteLength < offset + prefix.length) return false;
  for (let index = 0; index < prefix.length; index += 1) {
    if (bytes[offset + index] !== prefix.charCodeAt(index)) return false;
  }
  return true;
}

function isAvif(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12 || !matchesAscii(bytes, "ftyp", 4)) return false;
  const declaredSize =
    (((bytes[0] ?? 0) << 24) |
      ((bytes[1] ?? 0) << 16) |
      ((bytes[2] ?? 0) << 8) |
      (bytes[3] ?? 0)) >>>
    0;
  const boxEnd =
    declaredSize >= 12
      ? Math.min(bytes.byteLength, declaredSize, 64)
      : Math.min(bytes.byteLength, 64);
  // Major brand at offset 8..11; compatible brands start at offset 16 in 4-byte steps.
  if (matchesAscii(bytes, "avif", 8) || matchesAscii(bytes, "avis", 8)) return true;
  for (let offset = 16; offset + 4 <= boxEnd; offset += 4) {
    if (matchesAscii(bytes, "avif", offset) || matchesAscii(bytes, "avis", offset)) return true;
  }
  return false;
}

export type CitedHostContentRead =
  | {
      readonly status: "available";
      readonly bytes: Uint8Array;
      readonly digest: string;
      readonly byteLength: number;
    }
  | { readonly status: "unauthorized" }
  | { readonly status: "unavailable" };

/**
 * Bounded, window-scoped process-local staging for read-only cited host files
 * opened from Work and Chat replies. Entries are evicted oldest-first under
 * fixed entry and byte ceilings, purged on window revocation, and verified by
 * SHA-256 digest before serving.
 */
export class CitedHostContentStore {
  readonly #content: CodeContentStore;
  readonly #maxEntries: number;
  readonly #maxBytes: number;
  readonly #entries = new Map<
    string,
    { readonly windowId: WindowId; readonly reference: CodeContentReference }
  >();
  #totalBytes = 0;

  constructor(options?: { readonly maxEntries?: number; readonly maxBytes?: number }) {
    this.#maxEntries = options?.maxEntries ?? MAX_CITED_HOST_CONTENT_ENTRIES;
    this.#maxBytes = options?.maxBytes ?? MAX_CITED_HOST_CONTENT_BYTES;
    this.#content = new CodeContentStore({
      maximumEntries: this.#maxEntries + 1,
      maximumBytes: this.#maxBytes * 2,
    });
  }

  put(windowId: WindowId, bytes: Uint8Array): CodeContentReference | undefined {
    let reference: CodeContentReference;
    try {
      reference = this.#content.put(bytes);
    } catch {
      return undefined;
    }
    this.#entries.set(reference.contentId, { windowId, reference });
    this.#totalBytes += reference.byteLength;
    for (const stagedId of this.#entries.keys()) {
      if (
        stagedId === reference.contentId ||
        (this.#entries.size <= this.#maxEntries && this.#totalBytes <= this.#maxBytes)
      ) {
        break;
      }
      this.#release(stagedId);
    }
    return reference;
  }

  read(windowId: WindowId, contentId: string): CitedHostContentRead {
    const entry = this.#entries.get(contentId);
    if (entry === undefined || String(entry.windowId) !== String(windowId)) {
      return { status: "unauthorized" };
    }
    try {
      const bytes = this.#content.get(contentId);
      const digest = createHash("sha256").update(bytes).digest("hex");
      if (bytes.byteLength !== entry.reference.byteLength || digest !== entry.reference.digest) {
        return { status: "unavailable" };
      }
      return { status: "available", bytes, digest, byteLength: bytes.byteLength };
    } catch (error) {
      if (error instanceof CodeContentStoreError && error.code === "not-found") {
        return { status: "unavailable" };
      }
      return { status: "unavailable" };
    }
  }

  revokeWindow(windowId: WindowId): void {
    for (const [contentId, entry] of this.#entries) {
      if (String(entry.windowId) === String(windowId)) {
        this.#release(contentId);
      }
    }
  }

  #release(contentId: string): void {
    const entry = this.#entries.get(contentId);
    if (entry === undefined) return;
    this.#entries.delete(contentId);
    this.#totalBytes -= entry.reference.byteLength;
    this.#content.purge(contentId);
  }
}
