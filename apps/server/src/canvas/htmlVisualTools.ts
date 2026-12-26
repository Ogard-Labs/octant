import path from "node:path";
import {
  CANVAS_DESIGN_ASSET_MAX_BYTES,
  CANVAS_DESIGN_ASSETS_MAX_BYTES,
  CANVAS_DESIGN_ASSET_SCHEME,
  CANVAS_MAX_DESIGN_ASSETS,
  type CanvasDesignAsset,
  type CanvasDesignAssetResolution,
} from "@octant/contracts/canvas";
import type { OctantMode } from "@octant/contracts";
import { decideProfileToolConstraint, isToolAllowedByAllowlist } from "@octant/domain";
import type {
  PlatformHtmlPreviewOutcome,
  PlatformHtmlVisualHostPort,
  PlatformToolHostPort,
} from "@octant/plugin-host/ports/platform-tools";
import {
  HTML_VISUAL_TOOL_DEFINITION,
  HTML_VISUAL_TOOL_NAME,
  builtinHtmlVisualToolPlugin,
  composeBuiltinPlatformToolSet,
  detectHtmlInlineLayoutIssues,
} from "@octant/plugin-host/platform-tools";
import type { CanvasKeptImageOutcome } from "./canvasKeptImageStore";
import { sniffGeneratedImageMediaType } from "../image/generatedImageStore";
import { isProtectedSecretPath } from "../process/secretGuard";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import { readConfinedWorkFile } from "../work/workConfinedRead";
import { liveWorkFilesystem, type WorkFilesystemPort } from "../work/workFilesystemPort";
import { resolveContainedWorkPath } from "../work/workPathConfinement";

export { HTML_VISUAL_TOOL_DEFINITION, HTML_VISUAL_TOOL_NAME, detectHtmlInlineLayoutIssues };
export type HtmlPreviewOutcome = PlatformHtmlPreviewOutcome;

const MAX_HTML_BYTES = 256 * 1024;

export interface HtmlVisualToolDeps {
  readonly workspaceRoot?: string;
  /** Confined filesystem port for reading workspace `.html` files and images; defaults to `liveWorkFilesystem`. */
  readonly filesystem?: WorkFilesystemPort;
  readonly canReadImages?: () => boolean;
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
    readonly signal?: AbortSignal;
  }) => Promise<
    | { readonly status: "rendered"; readonly canvasId: string; readonly versionId?: string }
    | { readonly status: "refused"; readonly message: string }
  >;
  readonly mode?: OctantMode;
  readonly allowed?: () => boolean;
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
}

const SKIPPED_ADDRESS_PREFIX =
  /^(?:data:|blob:|https?:|\/\/|#|mailto:|tel:|javascript:|octant-asset:)/i;
const IMG_SRC_PATTERN = /(<img\b[^>]*?\bsrc\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi;
const CSS_URL_PATTERN = /(url\(\s*)(?:"([^"]*)"|'([^']*)'|([^"')\s][^)]*?))(\s*\))/gi;

function isLocalImageCandidate(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 1_024) return false;
  if (SKIPPED_ADDRESS_PREFIX.test(trimmed)) return false;
  return true;
}

interface ResolvedLocalImage {
  readonly relativePath: string;
  readonly mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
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
      warnings.push("Local images need Full access. Embed the picture as a data URI instead.");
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
      warnings.push("The pictures exceed the inline image budget. Use fewer or smaller pictures.");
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

  return { html: rewritten, assets, pictures, warnings };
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
      if (resolved.stat.size === 0 || resolved.stat.size > MAX_HTML_BYTES) {
        return {
          ok: false,
          error: "invalid-input",
          message: `HTML file must be 1 to ${MAX_HTML_BYTES} UTF-8 bytes.`,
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
        maximumBytes: MAX_HTML_BYTES,
        ...(resolved.stat.changedAt === undefined
          ? {}
          : { unchangedSince: resolved.stat.changedAt }),
      });
      if (bytes === undefined || bytes.byteLength === 0 || bytes.byteLength > MAX_HTML_BYTES) {
        return {
          ok: false,
          error: "invalid-input",
          message: `Could not read HTML file "${filePath}".`,
        };
      }
      const content = Buffer.from(bytes).toString("utf8");
      if (content.trim().length === 0) {
        return {
          ok: false,
          error: "invalid-input",
          message: `HTML file must be 1 to ${MAX_HTML_BYTES} UTF-8 bytes.`,
        };
      }
      const baseDir = path.relative(canonicalRoot, path.dirname(resolved.canonical));
      return { ok: true, html: content, baseDir };
    },
    preview: async ({ baseDir, ...input }, signal) => {
      const resolved =
        deps.workspaceRoot === undefined
          ? { html: input.html, warnings: [] as ReadonlyArray<string> }
          : await rewriteWorkspaceImages({
              filesystem,
              canReadImages: deps.canReadImages,
              keepImage: deps.keepImage,
              html: input.html,
              workspaceRoot: deps.workspaceRoot,
              ...(baseDir === undefined ? {} : { baseDir }),
              mode: "preview",
            });
      const outcome = await deps.previewHtml({
        ...input,
        html: resolved.html,
        ...(signal === undefined ? {} : { signal }),
      });
      if (outcome.status === "unavailable" || resolved.warnings.length === 0) {
        return outcome;
      }
      return {
        ...outcome,
        warnings: [...(outcome.warnings ?? []), ...resolved.warnings],
      };
    },
    render: async ({ baseDir, ...input }, signal) => {
      const resolved =
        deps.workspaceRoot === undefined
          ? { html: input.html, assets: [], pictures: [], warnings: [] }
          : await rewriteWorkspaceImages({
              filesystem,
              canReadImages: deps.canReadImages,
              keepImage: deps.keepImage,
              html: input.html,
              workspaceRoot: deps.workspaceRoot,
              ...(baseDir === undefined ? {} : { baseDir }),
              mode: "render",
            });
      if (resolved.warnings.length > 0) {
        return { status: "refused", message: resolved.warnings[0] ?? "Cannot keep the images." };
      }
      if (signal?.aborted || (resolved.assets.length > 0 && !deps.canReadImages?.())) {
        return { status: "refused", message: "The visual no longer has permission to publish." };
      }
      return deps.renderInlineHtml({
        ...input,
        html: resolved.html,
        ...(resolved.assets.length === 0 ? {} : { assets: resolved.assets }),
        ...(resolved.pictures === undefined ? {} : { pictures: resolved.pictures }),
        ...(signal === undefined ? {} : { signal }),
      });
    },
  };
}

export function createHtmlVisualTools(deps: HtmlVisualToolDeps): AppManagedToolSet {
  const allowlist = deps.toolConstraints ?? [];
  const port: PlatformToolHostPort = {
    turn: {
      mode: deps.mode ?? "code",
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
