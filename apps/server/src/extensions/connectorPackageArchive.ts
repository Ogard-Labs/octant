import { gunzipSync } from "node:zlib";
const NPM_PACKAGE_ROOT = "package";
const MAX_EXTRACTED_BYTES = 8 * 1024 * 1024;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_TAR_ENTRIES = 4_096;
interface ConnectorFile {
  readonly path: string;
  readonly content: Uint8Array;
}

/** Validate all members before any of the pinned Connector's files are written. */
export function extractConnectorFiles(tarballBytes: Uint8Array): ReadonlyArray<ConnectorFile> {
  let unzipped: Buffer;
  try {
    unzipped = gunzipSync(tarballBytes, { maxOutputLength: MAX_EXTRACTED_BYTES });
  } catch {
    throw new Error("npm package archive is invalid.");
  }
  if (unzipped.byteLength > MAX_EXTRACTED_BYTES) {
    throw new Error("npm package exceeds size limits.");
  }

  const entries: ConnectorFile[] = [];
  const paths = new Set<string>();
  let offset = 0;
  let count = 0;
  while (offset + 512 <= unzipped.byteLength) {
    const header = unzipped.subarray(offset, offset + 512);
    offset += 512;
    if (header.every((byte) => byte === 0)) break;
    count += 1;
    if (count > MAX_TAR_ENTRIES) throw new Error("npm package exceeds entry limits.");

    const name = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    const sizeText = readTarString(header, 124, 12).replaceAll("\u0000", "").trim();
    const size = sizeText === "" ? 0 : Number.parseInt(sizeText, 8);
    const typeFlag = header[156] ?? 0;
    if (!Number.isFinite(size) || size < 0 || offset + size > unzipped.byteLength) {
      throw new Error("npm package archive is invalid.");
    }
    const content = unzipped.subarray(offset, offset + size);
    offset += Math.ceil(size / 512) * 512;

    const isDirectory = typeFlag === 53 /* '5' */;
    const isFile = typeFlag === 0 || typeFlag === 48; /* '\0' | '0' */
    if (!isDirectory && !isFile) {
      // Symlinks, hardlinks, pax/GNU long-name headers, and specials are
      // refused rather than skipped: the reviewed package must be exactly the
      // stored package, and a skipped member could hide that difference.
      throw new Error("npm package contains an unsupported entry.");
    }
    const fullPath = prefix === "" ? name : `${prefix}/${name}`;
    const rootRelative = stripNpmPackageRoot(fullPath.replace(/^\.\//, ""));
    if (rootRelative === undefined) {
      throw new Error("npm package contains an unsafe path.");
    }
    if (rootRelative === "") continue;
    const path = rootRelative.replace(/\/+$/, "");
    if (isUnsafeRelativePath(path)) {
      throw new Error("npm package contains an unsafe path.");
    }
    if (paths.has(path)) {
      throw new Error("npm package contains a duplicate path.");
    }
    paths.add(path);
    if (isDirectory || rootRelative.endsWith("/")) {
      continue;
    }
    if (content.byteLength > MAX_FILE_BYTES) {
      throw new Error("npm package contains a file that exceeds size limits.");
    }
    entries.push({ path, content: Buffer.from(content) });
  }
  return entries;
}

function stripNpmPackageRoot(path: string): string | undefined {
  if (path === NPM_PACKAGE_ROOT) return "";
  if (!path.startsWith(`${NPM_PACKAGE_ROOT}/`)) return undefined;
  return path.slice(NPM_PACKAGE_ROOT.length + 1);
}

function readTarString(header: Uint8Array, start: number, length: number): string {
  const slice = header.subarray(start, start + length);
  const end = slice.indexOf(0);
  return Buffer.from(slice.subarray(0, end === -1 ? slice.length : end)).toString("utf8");
}

function isUnsafeRelativePath(path: string): boolean {
  if (path.length === 0 || path.startsWith("/") || path.includes("\\") || path.includes("\0")) {
    return true;
  }
  const segments = path.split("/");
  return segments.some(
    (segment) =>
      segment.length === 0 ||
      segment === "." ||
      segment === ".." ||
      [...segment].some((character) => {
        const codePoint = character.charCodeAt(0);
        return codePoint <= 0x1f || codePoint === 0x7f;
      }),
  );
}
