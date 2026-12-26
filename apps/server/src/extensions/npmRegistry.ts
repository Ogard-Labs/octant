import { createHash } from "node:crypto";
import { readBoundedResponseBody } from "./boundedResponseBody";
import { PACKAGE_FETCH_USER_AGENT, type PackageFetch } from "./packageHttps";
export const DEFAULT_NPM_REGISTRY_URL = "https://registry.npmjs.org";
const MAX_NPM_REGISTRY_JSON_BYTES = 8 * 1024 * 1024;
const MAX_NPM_TARBALL_BYTES = 8 * 1024 * 1024;
export const NPM_VERSION_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** Only the tarball URL of the release pinned by a bundled Connector is used. */
export async function fetchPinnedTarballUrl(input: {
  readonly fetch: PackageFetch;
  readonly registryUrl: string;
  readonly packageName: string;
  readonly requestedVersion: string;
}): Promise<string> {
  const response = await input.fetch(
    new URL(`/${encodeNpmName(input.packageName)}`, input.registryUrl).toString(),
    {
      headers: { accept: "application/json", "user-agent": PACKAGE_FETCH_USER_AGENT },
      redirect: "error",
    },
  );
  if (!response.ok) throw new Error("npm package metadata is unavailable.");
  const body = await parseRegistryJson<{
    versions?: Record<
      string,
      { dist?: { tarball?: string; integrity?: string; shasum?: string }; version?: string }
    >;
  }>(response);
  const release = body.versions?.[input.requestedVersion];
  if (release?.version !== input.requestedVersion)
    throw new Error("The registry did not return the pinned version.");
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
  return tarballUrl;
}

export async function downloadNpmTarball(input: {
  readonly fetch: PackageFetch;
  readonly registryUrl: string;
  readonly url: string;
}): Promise<Uint8Array> {
  assertAllowedNpmTarballUrl(input.url, input.registryUrl);
  const response = await input.fetch(input.url, {
    headers: { "user-agent": PACKAGE_FETCH_USER_AGENT },
    redirect: "error",
  });
  if (!response.ok) throw new Error("npm package download failed.");
  return readBoundedResponseBody(
    response,
    MAX_NPM_TARBALL_BYTES,
    "npm package exceeds size limits.",
  );
}

async function parseRegistryJson<T>(response: Response): Promise<T> {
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

export function verifyNpmTarballIntegrity(tarballBytes: Uint8Array, integrity: string): void {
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
}

function assertAllowedNpmTarballUrl(url: string, registryUrl: string): void {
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

function encodeNpmName(packageName: string): string {
  if (packageName.startsWith("@")) {
    const [scope, name] = packageName.slice(1).split("/");
    return `${encodeURIComponent(`@${scope}`)}/${encodeURIComponent(name ?? "")}`;
  }
  return encodeURIComponent(packageName);
}
