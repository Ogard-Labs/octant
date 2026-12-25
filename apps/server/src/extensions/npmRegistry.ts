import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { readBoundedResponseBody } from "./boundedResponseBody";
import { MARKETPLACE_FETCH_USER_AGENT, type MarketplaceFetch } from "./marketplaceRequestSignal";
import type { ExtensionArchiveEntry } from "./packageInspector";

/**
 * Shared npm registry access for pinned connector package installation and
 * provider CLI latest-version checks. Every request runs through the
 * marketplace fetch wrapper so the User-Agent stays constrained, redirects
 * stay disabled, and the host preference can suppress the request entirely.
 */

export const DEFAULT_NPM_REGISTRY_URL = "https://registry.npmjs.org";
export const MAX_NPM_REGISTRY_JSON_BYTES = 8 * 1024 * 1024;
export const MAX_NPM_TARBALL_BYTES = 8 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 16 * 1024 * 1024;
const MAX_TAR_ENTRIES = 1024;
const MAX_PACKAGE_FILE_BYTES = 4 * 1024 * 1024;
const NPM_PACKAGE_ROOT = "package";

export const NPM_VERSION_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export interface NpmPackageMetadata {
  readonly version: string;
  readonly tarballUrl: string;
  readonly integrity?: string;
  readonly shasum?: string;
  readonly publisher?: string;
  readonly license?: string;
}

export async function fetchNpmPackageMetadata(input: {
  readonly fetch: MarketplaceFetch;
  readonly registryUrl: string;
  readonly packageName: string;
  readonly requestedVersion?: string;
  readonly signal?: AbortSignal;
}): Promise<NpmPackageMetadata> {
  const response = await input.fetch(
    new URL(`/${encodeNpmName(input.packageName)}`, input.registryUrl).toString(),
    {
      headers: { accept: "application/json", "user-agent": MARKETPLACE_FETCH_USER_AGENT },
      redirect: "error",
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    },
  );
  if (!response.ok) throw new Error("npm package metadata is unavailable.");
  const body = await parseRegistryJson<{
    "dist-tags"?: { latest?: string };
    versions?: Record<
      string,
      {
        dist?: { tarball?: string; integrity?: string; shasum?: string };
        version?: string;
        license?: unknown;
        _npmUser?: { name?: unknown };
      }
    >;
    author?: { name?: string } | string;
    maintainers?: ReadonlyArray<{ name?: unknown }>;
    license?: unknown;
  }>(response);
  const version = input.requestedVersion ?? body["dist-tags"]?.latest;
  if (typeof version !== "string" || version.trim() === "") {
    throw new Error("npm package version is unavailable.");
  }
  const release = body.versions?.[version];
  const tarballUrl = release?.dist?.tarball;
  if (typeof tarballUrl !== "string" || tarballUrl.trim() === "") {
    throw new Error("npm package tarball is unavailable.");
  }
  assertAllowedNpmTarballUrl(tarballUrl, input.registryUrl);
  const integrity =
    typeof release?.dist?.integrity === "string" ? release.dist.integrity : undefined;
  const shasum = typeof release?.dist?.shasum === "string" ? release.dist.shasum : undefined;
  if (integrity === undefined && shasum === undefined) {
    throw new Error("npm package integrity metadata is unavailable.");
  }
  const publisher =
    typeof release?._npmUser?.name === "string"
      ? release._npmUser.name
      : typeof body.maintainers?.[0]?.name === "string"
        ? body.maintainers[0].name
        : undefined;
  const rawLicense = release?.license ?? body.license;
  const license =
    typeof rawLicense === "string" && rawLicense.trim() !== "" && rawLicense.length <= 256
      ? rawLicense.trim()
      : undefined;
  return {
    version,
    tarballUrl,
    ...(integrity === undefined ? {} : { integrity }),
    ...(shasum === undefined ? {} : { shasum }),
    ...(publisher === undefined ? {} : { publisher }),
    ...(license === undefined ? {} : { license }),
  };
}

export async function downloadNpmTarball(input: {
  readonly fetch: MarketplaceFetch;
  readonly registryUrl: string;
  readonly url: string;
  readonly signal?: AbortSignal;
}): Promise<Uint8Array> {
  assertAllowedNpmTarballUrl(input.url, input.registryUrl);
  const response = await input.fetch(input.url, {
    headers: { "user-agent": MARKETPLACE_FETCH_USER_AGENT },
    redirect: "error",
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (!response.ok) throw new Error("npm package download failed.");
  return readBoundedResponseBody(
    response,
    MAX_NPM_TARBALL_BYTES,
    "npm package exceeds size limits.",
  );
}

export async function parseRegistryJson<T>(response: Response): Promise<T> {
  const bytes = await readBoundedResponseBody(
    response,
    MAX_NPM_REGISTRY_JSON_BYTES,
    "npm registry response exceeds size limits.",
  );
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as T;
  } catch {
    throw new Error("npm registry returned invalid JSON.");
  }
}

export function verifyNpmTarballIntegrity(
  tarballBytes: Uint8Array,
  integrity: string | undefined,
  shasum: string | undefined,
): void {
  if (typeof integrity === "string" && integrity.trim() !== "") {
    const match = /^(sha512|sha256|sha1)-([A-Za-z0-9+/=]+)$/.exec(integrity.trim());
    const algorithm = match?.[1];
    const digest = match?.[2];
    if (algorithm === undefined || digest === undefined) {
      throw new Error("npm package integrity metadata is invalid.");
    }
    const expected = Buffer.from(digest, "base64");
    const actual = createHash(algorithm).update(tarballBytes).digest();
    if (expected.byteLength !== actual.byteLength || !expected.equals(actual)) {
      throw new Error("npm package integrity check failed.");
    }
    return;
  }
  if (typeof shasum === "string" && /^[0-9a-f]{40}$/i.test(shasum.trim())) {
    const actual = createHash("sha1").update(tarballBytes).digest("hex");
    if (actual !== shasum.trim().toLowerCase()) {
      throw new Error("npm package integrity check failed.");
    }
    return;
  }
  throw new Error("npm package integrity metadata is unavailable.");
}

export function assertAllowedNpmTarballUrl(url: string, registryUrl: string): void {
  let parsed: URL;
  let registry: URL;
  try {
    parsed = new URL(url);
    registry = new URL(registryUrl);
  } catch {
    throw new Error("npm package tarball URL is invalid.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("npm package tarball URL must use HTTPS.");
  }
  const allowed = new Set([registry.hostname, "registry.npmjs.org"]);
  if (!allowed.has(parsed.hostname)) {
    throw new Error("npm package tarball host is not allowed.");
  }
}

export function encodeNpmName(packageName: string): string {
  if (packageName.startsWith("@")) {
    const [scope, name] = packageName.slice(1).split("/");
    return `${encodeURIComponent(`@${scope}`)}/${encodeURIComponent(name ?? "")}`;
  }
  return encodeURIComponent(packageName);
}

/**
 * Extract files and directories from a pinned npm package tarball into
 * package-relative entries, rejecting unsafe paths, duplicates, and links.
 */
export function extractNpmTarballEntries(
  tarballBytes: Uint8Array,
): ReadonlyArray<ExtensionArchiveEntry> {
  let unzipped: Buffer;
  try {
    unzipped = gunzipSync(tarballBytes, { maxOutputLength: MAX_EXTRACTED_BYTES });
  } catch {
    throw new Error("npm package archive is invalid.");
  }
  if (unzipped.byteLength > MAX_EXTRACTED_BYTES) {
    throw new Error("npm package exceeds size limits.");
  }

  const entries: ExtensionArchiveEntry[] = [];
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
      throw new Error("npm package contains an unsupported entry.");
    }
    const fullPath = prefix === "" ? name : `${prefix}/${name}`;
    const rootRelative = stripNpmPackageRoot(fullPath.replace(/^\.\//, ""));
    if (rootRelative === undefined) {
      throw new Error("npm package contains an unsafe path.");
    }
    if (rootRelative === "") continue;
    const path = rootRelative.replace(/\/+$/, "");
    if (isUnsafeArchiveRelativePath(path)) {
      throw new Error("npm package contains an unsafe path.");
    }
    if (paths.has(path)) {
      throw new Error("npm package contains a duplicate path.");
    }
    paths.add(path);
    if (isDirectory || rootRelative.endsWith("/")) {
      entries.push({ path, kind: "directory" });
      continue;
    }
    if (content.byteLength > MAX_PACKAGE_FILE_BYTES) {
      throw new Error("npm package contains a file that exceeds size limits.");
    }
    entries.push({
      path,
      kind: "file",
      content: Buffer.from(content),
    });
  }
  return entries;
}

function stripNpmPackageRoot(path: string): string | undefined {
  if (path === NPM_PACKAGE_ROOT) return "";
  if (!path.startsWith(`${NPM_PACKAGE_ROOT}/`)) return undefined;
  return path.slice(NPM_PACKAGE_ROOT.length + 1);
}

function isUnsafeArchiveRelativePath(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\") || path.includes("\u0000")) {
    return true;
  }
  return path.split("/").some((segment) => segment === "" || segment === "." || segment === "..");
}

function readTarString(header: Uint8Array, start: number, length: number): string {
  const slice = header.subarray(start, start + length);
  const end = slice.indexOf(0);
  return Buffer.from(slice.subarray(0, end === -1 ? slice.length : end)).toString("utf8");
}
