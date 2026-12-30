import { Option, Schema } from "effect";
import { extname } from "node:path";

// These versions belong to the build command and the installed desktop
// independently. Change the matching marker when either side breaks the
// preview protocol. A match still requires a successful live shell bootstrap.
export const WORKTREE_PROTOCOL = {
  format: 1,
  rendererVersion: 1,
  bridgeVersion: 1,
  hostWireVersion: "1",
} as const;
export const WORKTREE_MANIFEST = "octant-worktree-manifest.json";
export const MAX_MANIFEST_BYTES = 2 * 1024 ** 2;
export const MAX_ASSET_BYTES = 32 * 1024 ** 2;
const MAX_BUILD_BYTES = 128 * 1024 ** 2;

const media = new Map([
  [".html", "text/html"],
  [".js", "text/javascript"],
  [".mjs", "text/javascript"],
  [".css", "text/css"],
  [".json", "application/json"],
  [".txt", "text/plain"],
  [".wasm", "application/wasm"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".ico", "image/x-icon"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".ogg", "audio/ogg"],
  [".ttf", "font/ttf"],
  [".otf", "font/otf"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
]);

/** Accept only ordinary, URL-safe build paths. Never interpret percent encoding here. */
export function worktreeContentType(path: string): string | undefined {
  const parts = path.split("/");
  if (
    path.length > 512 ||
    path === WORKTREE_MANIFEST ||
    parts.length > 16 ||
    parts.some((part) => !/^[a-zA-Z0-9_@+-][a-zA-Z0-9_@+.-]*$/.test(part) || /\.asar$/i.test(part))
  )
    return undefined;
  return media.get(extname(path).toLowerCase());
}

const Asset = Schema.Struct({
  relativePath: Schema.String,
  contentType: Schema.String,
  byteLength: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_ASSET_BYTES })),
  sha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
});
const Manifest = Schema.Struct({
  format: Schema.Literal(WORKTREE_PROTOCOL.format),
  rendererVersion: Schema.Literal(WORKTREE_PROTOCOL.rendererVersion),
  bridgeVersion: Schema.Literal(WORKTREE_PROTOCOL.bridgeVersion),
  hostWireVersion: Schema.Literal(WORKTREE_PROTOCOL.hostWireVersion),
  generation: Schema.String.check(Schema.isUUID(4)),
  assets: Schema.Array(Asset).check(Schema.isMaxLength(4096)),
});
const decode = Schema.decodeUnknownOption(Manifest, { onExcessProperty: "error" });

export type WorktreeManifest = typeof Manifest.Type;

export function readWorktreeManifest(bytes: Uint8Array): WorktreeManifest {
  const invalid = new Error("This worktree build is incomplete or incompatible with Nightly.");
  if (bytes.length > MAX_MANIFEST_BYTES) throw invalid;
  const decoded = decode(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  if (Option.isNone(decoded)) throw invalid;
  const seen = new Set<string>();
  let total = 0;
  for (const { relativePath, contentType, byteLength } of decoded.value.assets) {
    total += byteLength;
    if (
      total > MAX_BUILD_BYTES ||
      seen.has(relativePath) ||
      contentType !== worktreeContentType(relativePath)
    )
      throw invalid;
    seen.add(relativePath);
  }
  if (!seen.has("index.html") || !seen.has("canvas-preview/canvas-preview.html")) throw invalid;
  return decoded.value;
}
