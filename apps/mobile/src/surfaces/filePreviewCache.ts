import { File, Paths } from "expo-file-system";

const BASE64_CHUNK_SIZE = 0x8000;

export function encodeBase64Bytes(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(offset, offset + BASE64_CHUNK_SIZE);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}

export function decodeBase64Bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const PREVIEW_FILE_PREFIX = "octant-preview-";
const MAX_SANITIZED_NAME = 80;
const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "heic",
]);

/**
 * Produces a safe basename for a temporary preview file in `Paths.cache`,
 * stripping path separators and traversal characters while preserving a safe
 * extension so Quick Look and Android's viewer recognize the file type.
 */
export function sanitizePreviewFileName(raw: string): string {
  const base =
    raw
      .split(/[\\/]/)
      .filter((part) => part.length > 0)
      .at(-1) ?? "file.txt";
  const cleaned = base
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, MAX_SANITIZED_NAME);
  return cleaned.length > 0 ? cleaned : "file.txt";
}

export function isPreviewImage(fileName: string, mediaType?: string): boolean {
  if (mediaType !== undefined && mediaType.toLowerCase().startsWith("image/")) return true;
  const dot = fileName.lastIndexOf(".");
  if (dot < 0) return false;
  return IMAGE_EXTENSIONS.has(fileName.slice(dot + 1).toLowerCase());
}

/** Encodes image bytes as a `data:` URI for the in-app native image preview modal. */
export function imageDataUriFromBytes(bytes: Uint8Array, mediaType: string): string {
  const safeType = mediaType.startsWith("image/") ? mediaType : "image/png";
  return `data:${safeType};base64,${encodeBase64Bytes(bytes)}`;
}

/** Decodes a safe `data:image/...;base64,...` URL into raw bytes for Quick Look caching. */
export function bytesFromImageDataUrl(dataUrl: string): Uint8Array | undefined {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return undefined;
  try {
    return decodeBase64Bytes(dataUrl.slice(comma + 1));
  } catch {
    return undefined;
  }
}

/**
 * Reclaims temporary file preview copies left behind if the system closed the
 * app while Quick Look or an external viewer was open.
 */
export function reclaimFilePreviewCache(): void {
  try {
    for (const entry of Paths.cache.list()) {
      if (!(entry instanceof File) || !entry.name.startsWith(PREVIEW_FILE_PREFIX)) continue;
      try {
        entry.delete();
      } catch {
        // Leave for the next launch; continue reclaiming the rest.
      }
    }
  } catch {
    // Web or unreadable cache directory must not stop app launch.
  }
}

export interface CachedPreviewFile {
  readonly uri: string;
  readonly cleanup: () => void;
}

/**
 * Writes bytes to an app-private cache file named `octant-preview-<uuid>-<name>`
 * so native Quick Look (iOS) or FileProvider (Android) can present it safely.
 */
export function writeFilePreviewCache(input: {
  readonly fileName: string;
  readonly bytes: Uint8Array;
}): CachedPreviewFile {
  const safeName = sanitizePreviewFileName(input.fileName);
  const file = new File(
    Paths.cache,
    `${PREVIEW_FILE_PREFIX}${globalThis.crypto.randomUUID()}-${safeName}`,
  );
  let complete = false;
  try {
    file.create();
    const handle = file.open();
    try {
      handle.writeBytesSync(input.bytes);
    } finally {
      handle.close();
    }
    complete = true;
    return {
      uri: file.uri,
      cleanup: () => {
        try {
          if (file.exists) file.delete();
        } catch {
          // Next launch reclaims leftover preview copies.
        }
      },
    };
  } finally {
    if (!complete && file.exists) file.delete();
  }
}
