import { createRequire } from "node:module";
import {
  CANVAS_LOOK_FACE_FILES,
  canvasLookFaceRules,
  designBrandDeclarations,
  designBrandScheme,
} from "./shareKit.ts";

/** The viewer's path for a bundled face, on the public origin. */
export const VIEWER_FACE_PREFIX = "/static/fonts/";
/** A frame's path for a bundled face, on the user-content origin. */
export const FRAME_FACE_PREFIX = "/f/fonts/";

// The viewer's own colours, each drawn from the kit role a look sets, so the
// page around the blocks wears the look the blocks do.
const VIEWER_ROLES: ReadonlyArray<readonly [string, string]> = [
  ["--bg", "--oct-bg"],
  ["--fg", "--oct-fg"],
  ["--muted", "--oct-muted"],
  ["--line", "--oct-border"],
  ["--surface", "--oct-surface"],
  ["--accent", "--oct-accent-fg"],
  ["--info", "--oct-accent-soft"],
  ["--success", "--oct-success-soft"],
  ["--warning", "--oct-warn-soft"],
  ["--danger", "--oct-danger-soft"],
  ["--diff-add", "--oct-success-fg"],
  ["--diff-remove", "--oct-danger-fg"],
  ["--error", "--oct-danger-fg"],
  ["--focus", "--oct-accent"],
];

/**
 * The stylesheet a share's look is drawn with, served from the share's own
 * address so the viewer's `style-src 'self'` holds. Every token passes the
 * brand rule designs are drawn with; one it refuses is left out. The look
 * names its scheme, so it holds in the reader's light and dark settings alike.
 */
export function shareLookStylesheet(look: Readonly<Record<string, string>>): string {
  const roles = VIEWER_ROLES.map(([own, role]) => `${own}: var(${role});`).join(" ");
  return [
    canvasLookFaceRules(look, (file) => `${VIEWER_FACE_PREFIX}${file}`),
    `:root { color-scheme: ${designBrandScheme(look)}; ${designBrandDeclarations(look)} ${roles} }`,
    "body { font-family: var(--oct-font-body); }",
    "h1, h2, h3, h4, h5, h6 { font-family: var(--oct-font-heading, var(--oct-font-body)); color: var(--oct-fg-strong, var(--fg)); }",
    "pre, code { font-family: var(--oct-font-mono); }",
    ".design-frame { background: var(--bg); }",
  ]
    .filter((rule) => rule !== "")
    .join("\n");
}

const moduleRequire = createRequire(import.meta.url);
const faceFiles = new Map(CANVAS_LOOK_FACE_FILES.map((face) => [face.file, face]));
const faceBytes = new Map<string, ArrayBuffer | null>();

/**
 * A bundled face's bytes by its file name, read once from the package the app
 * bundles it from. Any other name, or a file this install lacks, is undefined.
 */
export async function bundledFace(file: string): Promise<ArrayBuffer | undefined> {
  const face = faceFiles.get(file);
  if (face === undefined) return undefined;
  const cached = faceBytes.get(file);
  if (cached !== undefined) return cached ?? undefined;
  let bytes: ArrayBuffer | null = null;
  try {
    bytes = await Bun.file(
      moduleRequire.resolve(`${face.package}/files/${face.file}`),
    ).arrayBuffer();
  } catch {
    bytes = null;
  }
  faceBytes.set(file, bytes);
  return bytes ?? undefined;
}

/**
 * A bundled face served from this service's own origin. A face changes only
 * with the package that holds it, so a reader may keep it a day.
 */
export async function faceResponse(
  file: string,
  headers: Readonly<Record<string, string>>,
): Promise<Response | undefined> {
  const bytes = await bundledFace(file);
  if (bytes === undefined) return undefined;
  return new Response(bytes, {
    headers: {
      ...headers,
      "content-type": "font/woff2",
      "cache-control": "public, max-age=86400",
    },
  });
}
