import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import path from "node:path";
import {
  CANVAS_DESIGN_ASSET_MAX_BYTES,
  CANVAS_DESIGN_ASSETS_MAX_BYTES,
  CANVAS_DESIGN_ASSET_SCHEME,
  CANVAS_MAX_DESIGN_ASSETS,
  type CanvasDesignAsset,
  type CanvasDesignAssetResolution,
} from "@octant/contracts/canvas";
import type { ThreadRoute } from "@octant/contracts";
import { decideProfileToolConstraint, isToolAllowedByAllowlist } from "@octant/domain";
import type {
  PlatformHtmlPreviewOutcome,
  PlatformHtmlVisualHostPort,
  PlatformToolHostPort,
} from "@octant/plugin-host/ports/platform-tools";
import {
  HTML_VISUAL_TOOL_DEFINITION,
  HTML_VISUAL_TOOL_NAME,
  MAX_HTML_BYTES,
  MAX_HTML_FILE_BYTES,
  authoredHtmlBytes,
  builtinHtmlVisualToolPlugin,
  composeBuiltinPlatformToolSet,
  detectHtmlInlineLayoutIssues,
} from "@octant/plugin-host/platform-tools";
import type { CanvasKeptImageOutcome } from "./canvasKeptImageStore";
import { sniffGeneratedImageMediaType } from "../image/generatedImageStore";
import { isProtectedSecretPath } from "../process/secretGuard";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import { readConfinedWorkFile } from "../folder/workConfinedRead";
import { liveWorkFilesystem, type WorkFilesystemPort } from "../folder/workFilesystemPort";
import { resolveContainedWorkPath } from "../folder/workPathConfinement";

export { HTML_VISUAL_TOOL_DEFINITION, HTML_VISUAL_TOOL_NAME, detectHtmlInlineLayoutIssues };
export type HtmlPreviewOutcome = PlatformHtmlPreviewOutcome;

export interface HtmlVisualToolDeps {
  readonly workspaceRoot?: string;
  /** Confined filesystem port for reading workspace `.html` files and images; defaults to `liveWorkFilesystem`. */
  readonly filesystem?: WorkFilesystemPort;
  readonly canReadImages?: () => boolean;
  /** Absent where the thread has no Project folder; embedded pictures then stay in the page. */
  readonly keepImage?: (bytes: Uint8Array) => Promise<CanvasKeptImageOutcome>;
  readonly previewHtml: (input: {
    readonly html: string;
    readonly width: number;
    readonly appearance: "dark" | "light";
    readonly publicAssets?: ReadonlyArray<string>;
    readonly signal?: AbortSignal;
  }) => Promise<HtmlPreviewOutcome | { readonly status: "unavailable"; readonly message: string }>;
  readonly renderInlineHtml: (input: {
    readonly title: string;
    readonly html: string;
    readonly height: number;
    readonly assets?: ReadonlyArray<CanvasDesignAsset>;
    readonly pictures?: ReadonlyArray<CanvasDesignAssetResolution>;
    /** The host read a picture file for this page, so its authority is checked again to publish. */
    readonly readsImages?: boolean;
    readonly signal?: AbortSignal;
  }) => Promise<
    | { readonly status: "rendered"; readonly canvasId: string; readonly versionId?: string }
    | { readonly status: "refused"; readonly message: string }
  >;
  readonly mode?: ThreadRoute;
  readonly allowed?: () => boolean;
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
}

const SKIPPED_ADDRESS_PREFIX =
  /^(?:data:|blob:|https?:|\/\/|#|mailto:|tel:|javascript:|octant-asset:|octant-embedded:)/i;
const IMG_SRC_PATTERN = /(<img\b[^>]*?\bsrc\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi;
const CSS_URL_PATTERN = /(url\(\s*)(?:"([^"]*)"|'([^']*)'|([^"')\s][^)]*?))(\s*\))/gi;

// Where a page may name a declared picture: a `src` value or a `url()`.
const EMBEDDED_PICTURE_PATTERN =
  /((?<=[\s"'/])src\s*=\s*["']?|\burl\(\s*["']?)(data:image\/(?:png|jpe?g|gif|webp);base64,([A-Za-z0-9+/]+={0,2}))/gi;
const EMBEDDED_TOKEN_PATTERN = /octant-embedded:(\d+);/g;
const KEPT_PICTURES_NOTE = `A visual keeps up to ${String(CANVAS_MAX_DESIGN_ASSETS)} pictures, ${String(CANVAS_DESIGN_ASSET_MAX_BYTES / 1024 / 1024)} MB each and ${String(CANVAS_DESIGN_ASSETS_MAX_BYTES / 1024 / 1024)} MB in all. Use fewer or smaller pictures.`;

type VisualImageType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

interface EmbeddedPicture {
  readonly address: string;
  readonly mediaType: VisualImageType;
  readonly bytes: Uint8Array;
}

/** Rewrites the page outside its `<script>` elements, in one pass over the text. */
function outsideScripts(html: string, rewrite: (part: string) => string): string {
  const lower = html.toLowerCase();
  let written = "";
  let from = 0;
  while (from < html.length) {
    const open = lower.indexOf("<script", from);
    if (open === -1) return written + rewrite(html.slice(from));
    const close = lower.indexOf("</script", open);
    const end = close === -1 ? html.length : close;
    written += rewrite(html.slice(from, open)) + html.slice(open, end);
    from = end;
    if (close !== -1) {
      written += html.slice(close, close + 8);
      from = close + 8;
    }
  }
  return written;
}

/**
 * Takes the pictures an agent embedded as base64 out of the page and leaves a
 * short token for each, so the page's own size and the scans below never carry
 * them. The bytes came with the page: keeping them reads no file.
 */
function liftEmbeddedPictures(html: string): {
  readonly html: string;
  readonly pictures: ReadonlyArray<EmbeddedPicture>;
} {
  const pictures: EmbeddedPicture[] = [];
  const indexes = new Map<string, number>();
  const lifted = outsideScripts(html, (part) =>
    part.replace(
      EMBEDDED_PICTURE_PATTERN,
      (whole, lead: string, address: string, base64: string) => {
        let index = indexes.get(address);
        if (index === undefined) {
          const bytes = Buffer.from(base64, "base64");
          const mediaType = sniffGeneratedImageMediaType(bytes);
          if (mediaType === undefined) return whole;
          index = pictures.push({ address, mediaType, bytes }) - 1;
          indexes.set(address, index);
        }
        return `${lead}octant-embedded:${String(index)};`;
      },
    ),
  );
  return { html: lifted, pictures };
}

/**
 * The embedded pictures a visual keeps beside its page: the largest first,
 * within what its picture files left of the budget. The rest stay written in
 * the page and count toward its size, as small icons always have.
 */
function embeddedPicturesToKeep(
  pictures: ReadonlyArray<EmbeddedPicture>,
  used: { readonly count: number; readonly bytes: number },
): ReadonlySet<number> {
  const kept = new Set<number>();
  let bytes = used.bytes;
  const largestFirst = pictures
    .map((picture, index) => ({ index, size: picture.bytes.length }))
    .sort((left, right) => right.size - left.size || left.index - right.index);
  for (const { index, size } of largestFirst) {
    if (used.count + kept.size >= CANVAS_MAX_DESIGN_ASSETS) break;
    if (size > CANVAS_DESIGN_ASSET_MAX_BYTES || bytes + size > CANVAS_DESIGN_ASSETS_MAX_BYTES)
      continue;
    kept.add(index);
    bytes += size;
  }
  return kept;
}

function placeEmbeddedPictures(html: string, addresses: ReadonlyArray<string>): string {
  return html.replace(
    EMBEDDED_TOKEN_PATTERN,
    (whole, index: string) => addresses[Number(index)] ?? whole,
  );
}

function isLocalImageCandidate(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 1_024) return false;
  if (SKIPPED_ADDRESS_PREFIX.test(trimmed)) return false;
  return true;
}

interface ResolvedLocalImage {
  readonly relativePath: string;
  readonly mediaType: VisualImageType;
  readonly bytes: Uint8Array;
}

function normalizeWorkspaceCandidate(
  rawPath: string,
  resolvedRoot: string,
  canonicalRoot: string,
  baseDir?: string,
): string | undefined {
  let candidate: string;
  if (path.isAbsolute(rawPath)) {
    const resolved = path.resolve(rawPath);
    if (resolved === resolvedRoot || resolved.startsWith(`${resolvedRoot}${path.sep}`)) {
      candidate = path.join(canonicalRoot, path.relative(resolvedRoot, resolved));
    } else if (resolved === canonicalRoot || resolved.startsWith(`${canonicalRoot}${path.sep}`)) {
      candidate = resolved;
    } else {
      return undefined;
    }
  } else {
    candidate = path.resolve(canonicalRoot, baseDir ?? "", rawPath);
  }
  if (candidate !== canonicalRoot && !candidate.startsWith(`${canonicalRoot}${path.sep}`)) {
    return undefined;
  }
  return candidate;
}

async function readConfinedWorkspaceImage(
  filesystem: WorkFilesystemPort,
  candidate: string,
  workspaceRoot: string,
  canonicalRoot: string,
  baseDir: string | undefined,
): Promise<ResolvedLocalImage | undefined> {
  const stripped = candidate.trim().split(/[?#]/, 1)[0] ?? "";
  if (stripped.length === 0) return undefined;
  // A missing picture beside an HTML file must not silently become a
  // different picture with the same name at the workspace root.
  const sourcePath = normalizeWorkspaceCandidate(stripped, workspaceRoot, canonicalRoot, baseDir);
  if (sourcePath === undefined) return undefined;
  const resolved = await resolveContainedWorkPath(filesystem, canonicalRoot, sourcePath);
  if (resolved === undefined || !resolved.stat.isFile) return undefined;
  if (isProtectedSecretPath(sourcePath) || isProtectedSecretPath(resolved.canonical))
    return undefined;
  if (resolved.stat.size === 0 || resolved.stat.size > CANVAS_DESIGN_ASSET_MAX_BYTES)
    return undefined;
  if ((await filesystem.realpath(workspaceRoot).catch(() => undefined)) !== canonicalRoot) {
    return undefined;
  }
  const bytes = await readConfinedWorkFile({
    filesystem,
    canonicalPath: resolved.canonical,
    expected: resolved.stat,
    maximumBytes: CANVAS_DESIGN_ASSET_MAX_BYTES,
    ...(resolved.stat.changedAt === undefined ? {} : { unchangedSince: resolved.stat.changedAt }),
  });
  if (bytes === undefined || bytes.byteLength === 0) return undefined;
  const mediaType = sniffGeneratedImageMediaType(bytes);
  if (mediaType === undefined) return undefined;
  const relativePath = path.relative(canonicalRoot, resolved.canonical).split(path.sep).join("/");
  if (relativePath.length === 0 || relativePath.startsWith("..")) return undefined;
  return { relativePath, mediaType, bytes };
}

async function rewriteWorkspaceImages(input: {
  readonly filesystem: WorkFilesystemPort;
  readonly html: string;
  readonly workspaceRoot: string;
  readonly baseDir?: string;
  readonly mode: "preview" | "render";
  readonly keepImage?: HtmlVisualToolDeps["keepImage"];
  readonly canReadImages?: HtmlVisualToolDeps["canReadImages"];
}): Promise<{
  readonly html: string;
  readonly assets: ReadonlyArray<CanvasDesignAsset>;
  readonly pictures?: ReadonlyArray<CanvasDesignAssetResolution>;
  readonly pictureBytes?: number;
  readonly warnings: ReadonlyArray<string>;
}> {
  const resolvedRoot = path.resolve(input.workspaceRoot);
  let canonicalRoot: string;
  try {
    canonicalRoot = await input.filesystem.realpath(resolvedRoot);
  } catch {
    return { html: input.html, assets: [], warnings: [] };
  }
  const candidates = new Set<string>();
  for (const match of input.html.matchAll(IMG_SRC_PATTERN)) {
    const raw = match[2] ?? match[3] ?? "";
    if (isLocalImageCandidate(raw)) candidates.add(raw);
  }
  for (const match of input.html.matchAll(CSS_URL_PATTERN)) {
    const raw = match[2] ?? match[3] ?? match[4] ?? "";
    if (isLocalImageCandidate(raw)) candidates.add(raw);
  }
  if (candidates.size === 0) {
    return { html: input.html, assets: [], warnings: [] };
  }

  const replacements = new Map<string, string>();
  const assets: CanvasDesignAsset[] = [];
  const pictures: CanvasDesignAssetResolution[] = [];
  const assetIdByRelPath = new Map<string, string>();
  const warnings: string[] = [];
  let totalBytes = 0;

  for (const raw of candidates) {
    if (input.canReadImages?.() !== true) {
      warnings.push(
        "Local images need Full access. Write the page to an .html file with each picture as a base64 data URI, and pass its path.",
      );
      break;
    }
    const resolved = await readConfinedWorkspaceImage(
      input.filesystem,
      raw,
      resolvedRoot,
      canonicalRoot,
      input.baseDir,
    );
    if (resolved === undefined) {
      warnings.push(
        `Local image "${raw.slice(0, 120)}" could not be resolved inside the thread workspace.`,
      );
      continue;
    }
    const existing = assetIdByRelPath.get(resolved.relativePath);
    if (existing !== undefined) {
      replacements.set(raw, existing);
      continue;
    }
    if (
      assetIdByRelPath.size >= CANVAS_MAX_DESIGN_ASSETS ||
      totalBytes + resolved.bytes.length > CANVAS_DESIGN_ASSETS_MAX_BYTES
    ) {
      warnings.push(KEPT_PICTURES_NOTE);
      break;
    }
    if (input.canReadImages() !== true) {
      warnings.push("Full access is no longer available for local images.");
      break;
    }
    totalBytes += resolved.bytes.length;
    const data = Buffer.from(resolved.bytes).toString("base64");
    let address = `data:${resolved.mediaType};base64,${data}`;
    if (input.mode === "render") {
      const kept = await input.keepImage?.(resolved.bytes);
      if (kept?.status !== "kept") {
        warnings.push(kept?.reason ?? "The image could not be kept with this visual.");
        break;
      }
      const assetId = `img-${String(assets.length + 1)}` as CanvasDesignAsset["assetId"];
      assets.push({
        assetId,
        source: { kind: "kept-image", sha256: kept.sha256, byteLength: kept.byteLength },
      });
      pictures.push({ assetId, status: "resolved", mediaType: resolved.mediaType, data });
      address = `${CANVAS_DESIGN_ASSET_SCHEME}${assetId}`;
    }
    assetIdByRelPath.set(resolved.relativePath, address);
    replacements.set(raw, address);
  }

  if (replacements.size === 0) {
    return { html: input.html, assets, warnings };
  }

  const rewritten = input.html
    .replace(
      IMG_SRC_PATTERN,
      (whole, lead: string, doubled: string | undefined, single: string | undefined) => {
        const raw = doubled ?? single ?? "";
        const next = replacements.get(raw);
        if (next === undefined) return whole;
        const quote = doubled !== undefined ? '"' : "'";
        return `${lead}${quote}${next}${quote}`;
      },
    )
    .replace(
      CSS_URL_PATTERN,
      (
        whole,
        lead: string,
        doubled: string | undefined,
        single: string | undefined,
        bare: string | undefined,
        tail: string,
      ) => {
        const raw = doubled ?? single ?? bare ?? "";
        const next = replacements.get(raw);
        if (next === undefined) return whole;
        // Preserve original quoting so a single-quoted or bare url() inside a
        // double-quoted HTML style="..." attribute never terminates the attribute.
        if (doubled !== undefined) return `${lead}"${next}"${tail}`;
        if (single !== undefined) return `${lead}'${next}'${tail}`;
        return `${lead}${next}${tail}`;
      },
    );

  return { html: rewritten, assets, pictures, pictureBytes: totalBytes, warnings };
}

/** Resolves picture files, then settles which embedded pictures the visual keeps. */
async function resolveVisualPictures(
  deps: HtmlVisualToolDeps,
  filesystem: WorkFilesystemPort,
  input: { readonly html: string; readonly baseDir?: string; readonly mode: "preview" | "render" },
): Promise<{
  readonly html: string;
  readonly assets: ReadonlyArray<CanvasDesignAsset>;
  readonly pictures: ReadonlyArray<CanvasDesignAssetResolution>;
  readonly readsImages: boolean;
  readonly warnings: ReadonlyArray<string>;
  /** Why the page may be too large: pictures its budget could not take. */
  readonly leftInPage?: string;
}> {
  const lifted = liftEmbeddedPictures(input.html);
  const files =
    deps.workspaceRoot === undefined
      ? { html: lifted.html, assets: [], pictures: [], pictureBytes: 0, warnings: [] }
      : await rewriteWorkspaceImages({
          filesystem,
          canReadImages: deps.canReadImages,
          keepImage: deps.keepImage,
          html: lifted.html,
          workspaceRoot: deps.workspaceRoot,
          ...(input.baseDir === undefined ? {} : { baseDir: input.baseDir }),
          mode: input.mode,
        });
  const assets = [...files.assets];
  const pictures = [...(files.pictures ?? [])];
  const keepImage = deps.keepImage;
  const kept =
    keepImage === undefined
      ? new Set<number>()
      : embeddedPicturesToKeep(lifted.pictures, {
          count: assets.length,
          bytes: files.pictureBytes ?? 0,
        });
  const addresses = lifted.pictures.map((picture) => picture.address);
  const warnings = [...files.warnings];
  if (input.mode === "render" && keepImage !== undefined && warnings.length === 0) {
    for (const index of kept) {
      const picture = lifted.pictures[index];
      if (picture === undefined) continue;
      const copy = await keepImage(picture.bytes);
      if (copy.status !== "kept") {
        warnings.push(copy.reason);
        break;
      }
      const assetId = `img-${String(assets.length + 1)}` as CanvasDesignAsset["assetId"];
      assets.push({
        assetId,
        source: { kind: "kept-image", sha256: copy.sha256, byteLength: copy.byteLength },
      });
      pictures.push({
        assetId,
        status: "resolved",
        mediaType: picture.mediaType,
        data: Buffer.from(picture.bytes).toString("base64"),
      });
      addresses[index] = `${CANVAS_DESIGN_ASSET_SCHEME}${assetId}`;
    }
  }
  return {
    html: placeEmbeddedPictures(files.html, addresses),
    assets,
    pictures,
    readsImages: files.assets.length > 0,
    warnings,
    ...(kept.size < lifted.pictures.length && keepImage !== undefined
      ? { leftInPage: KEPT_PICTURES_NOTE }
      : {}),
  };
}

/**
 * Host-side capability adapter for `PlatformHtmlVisualHostPort`. Enforces
 * race-safe workspace-folder confinement when reading `.html` files and
 * resolving local workspace image references.
 */
export function createHtmlVisualHostPort(deps: HtmlVisualToolDeps): PlatformHtmlVisualHostPort {
  const filesystem = deps.filesystem ?? liveWorkFilesystem;
  return {
    readSource: async ({ html: inlineHtml, path: rawPath }) => {
      if (inlineHtml !== undefined) {
        if (
          inlineHtml.trim().length === 0 ||
          Buffer.byteLength(inlineHtml, "utf8") > MAX_HTML_BYTES
        ) {
          return {
            ok: false,
            error: "invalid-input",
            message: `html must be 1 to ${MAX_HTML_BYTES} UTF-8 bytes.`,
          };
        }
        return { ok: true, html: inlineHtml };
      }
      const filePath = rawPath?.trim();
      if (filePath === undefined || !filePath.toLowerCase().endsWith(".html")) {
        return {
          ok: false,
          error: "invalid-input",
          message: "path must point to an .html file.",
        };
      }
      if (deps.workspaceRoot === undefined) {
        return {
          ok: false,
          error: "invalid-input",
          message:
            "Reading an .html file path requires a workspace folder; pass inline html instead.",
        };
      }
      const root = path.resolve(deps.workspaceRoot);
      let canonicalRoot: string;
      try {
        canonicalRoot = await filesystem.realpath(root);
      } catch {
        return {
          ok: false,
          error: "invalid-input",
          message: `Could not read HTML file "${filePath}".`,
        };
      }
      const candidate = normalizeWorkspaceCandidate(filePath, root, canonicalRoot);
      if (candidate === undefined) {
        return {
          ok: false,
          error: "invalid-input",
          message: "path must stay inside this thread's workspace folder.",
        };
      }
      const resolved = await resolveContainedWorkPath(filesystem, canonicalRoot, candidate);
      if (resolved === undefined || !resolved.stat.isFile) {
        return {
          ok: false,
          error: "invalid-input",
          message: "path must stay inside this thread's workspace folder.",
        };
      }
      if (isProtectedSecretPath(candidate) || isProtectedSecretPath(resolved.canonical)) {
        return {
          ok: false,
          error: "invalid-input",
          message: "path refers to a protected secret file.",
        };
      }
      if (resolved.stat.size === 0 || resolved.stat.size > MAX_HTML_FILE_BYTES) {
        return {
          ok: false,
          error: "invalid-input",
          message: `HTML file must be 1 to ${MAX_HTML_FILE_BYTES} UTF-8 bytes.`,
        };
      }
      if ((await filesystem.realpath(root).catch(() => undefined)) !== canonicalRoot) {
        return {
          ok: false,
          error: "invalid-input",
          message: "path must stay inside this thread's workspace folder.",
        };
      }
      const bytes = await readConfinedWorkFile({
        filesystem,
        canonicalPath: resolved.canonical,
        expected: resolved.stat,
        maximumBytes: MAX_HTML_FILE_BYTES,
        ...(resolved.stat.changedAt === undefined
          ? {}
          : { unchangedSince: resolved.stat.changedAt }),
      });
      if (bytes === undefined || bytes.byteLength === 0 || bytes.byteLength > MAX_HTML_FILE_BYTES) {
        return {
          ok: false,
          error: "invalid-input",
          message: `Could not read HTML file "${filePath}".`,
        };
      }
      const content = Buffer.from(bytes).toString("utf8");
      if (content.trim().length === 0 || authoredHtmlBytes(content) > MAX_HTML_BYTES) {
        return {
          ok: false,
          error: "invalid-input",
          message: `HTML file must be 1 to ${MAX_HTML_BYTES} UTF-8 bytes without its embedded pictures.`,
        };
      }
      const baseDir = path.relative(canonicalRoot, path.dirname(resolved.canonical));
      return { ok: true, html: content, baseDir };
    },
    preview: async ({ baseDir, ...input }, signal) => {
      const resolved = await resolveVisualPictures(deps, filesystem, {
        html: input.html,
        ...(baseDir === undefined ? {} : { baseDir }),
        mode: "preview",
      });
      const outcome = await deps.previewHtml({
        ...input,
        html: resolved.html,
        ...(signal === undefined ? {} : { signal }),
      });
      const warnings = [
        ...resolved.warnings,
        ...(resolved.leftInPage === undefined ? [] : [resolved.leftInPage]),
      ];
      if (outcome.status === "unavailable" || warnings.length === 0) return outcome;
      return { ...outcome, warnings: [...(outcome.warnings ?? []), ...warnings] };
    },
    render: async ({ baseDir, ...input }, signal) => {
      const resolved = await resolveVisualPictures(deps, filesystem, {
        html: input.html,
        ...(baseDir === undefined ? {} : { baseDir }),
        mode: "render",
      });
      if (resolved.warnings.length > 0) {
        return { status: "refused", message: resolved.warnings[0] ?? "Cannot keep the images." };
      }
      if (signal?.aborted || (resolved.readsImages && !deps.canReadImages?.())) {
        return { status: "refused", message: "The visual no longer has permission to publish." };
      }
      const rendered = await deps.renderInlineHtml({
        ...input,
        html: resolved.html,
        ...(resolved.assets.length === 0
          ? {}
          : {
              assets: resolved.assets,
              pictures: resolved.pictures,
              readsImages: resolved.readsImages,
            }),
        ...(signal === undefined ? {} : { signal }),
      });
      return rendered.status === "refused" && resolved.leftInPage !== undefined
        ? { ...rendered, message: `${rendered.message} ${resolved.leftInPage}` }
        : rendered;
    },
  };
}

export function createHtmlVisualTools(deps: HtmlVisualToolDeps): AppManagedToolSet {
  const allowlist = deps.toolConstraints ?? [];
  const port: PlatformToolHostPort = {
    turn: {
      mode: deps.mode ?? THREAD_ROUTE.checkout,
      inPlan: () => false,
      fullAccess: () => true,
      allowed: deps.allowed ?? (() => true),
    },
    html: createHtmlVisualHostPort(deps),
  };
  const set = composeBuiltinPlatformToolSet({
    plugins: [builtinHtmlVisualToolPlugin],
    port,
    allowTool: (name) => isToolAllowedByAllowlist(allowlist, name),
  });
  return {
    definitions: set.definitions,
    close: async () => {
      await set.close();
    },
    execute: async ({ name, inputJson, signal }) => {
      const profile = decideProfileToolConstraint({
        toolId: HTML_VISUAL_TOOL_NAME,
        toolConstraints: allowlist,
        profileDisplayName: deps.profileDisplayName ?? "the bound profile",
      });
      if (profile.status === "refused") {
        return {
          result: { error: "profile-tool-refused", message: profile.reason },
          isError: true,
        };
      }
      const outcome = await set.execute({
        name,
        inputJson,
        ...(signal === undefined ? {} : { signal }),
      });
      return {
        result: outcome.result,
        isError: outcome.isError === true,
        ...(outcome.images === undefined ? {} : { images: outcome.images }),
      };
    },
  };
}
