import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import {
  CANVAS_DESIGN_ASSET_MAX_BYTES,
  CANVAS_DESIGN_ASSETS_MAX_BYTES,
  CANVAS_DESIGN_ASSET_SCHEME,
  CANVAS_MAX_DESIGN_ASSETS,
  type CanvasDesignAsset,
} from "@octant/contracts/canvas";
import type { OctantMode } from "@octant/contracts";
import { decideProfileToolConstraint, isToolAllowedByAllowlist } from "@octant/domain";
import type {
  PlatformHtmlPreviewOutcome,
  PlatformHtmlVisualHostPort,
  PlatformToolHostPort,
} from "@octant/plugin-api/platform-tools";
import {
  HTML_VISUAL_TOOL_DEFINITION,
  HTML_VISUAL_TOOL_NAME,
  builtinHtmlVisualToolPlugin,
  composeBuiltinPlatformToolSet,
  detectHtmlInlineLayoutIssues,
} from "@octant/plugin-host/platform-tools";
import { sniffGeneratedImageMediaType } from "../image/generatedImageStore";
import { isProtectedSecretPath } from "../process/secretGuard";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";

export { HTML_VISUAL_TOOL_DEFINITION, HTML_VISUAL_TOOL_NAME, detectHtmlInlineLayoutIssues };
export type HtmlPreviewOutcome = PlatformHtmlPreviewOutcome;

const MAX_HTML_BYTES = 256 * 1024;

export interface HtmlVisualToolDeps {
  readonly workspaceRoot?: string;
  readonly previewHtml: (input: {
    readonly html: string;
    readonly width: number;
    readonly appearance: "dark" | "light";
    readonly signal?: AbortSignal;
  }) => Promise<HtmlPreviewOutcome | { readonly status: "unavailable"; readonly message: string }>;
  readonly renderInlineHtml: (input: {
    readonly title: string;
    readonly html: string;
    readonly height: number;
    readonly assets?: ReadonlyArray<CanvasDesignAsset>;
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

async function readConfinedWorkspaceImage(
  candidate: string,
  canonicalRoot: string,
  baseDir: string | undefined,
): Promise<ResolvedLocalImage | undefined> {
  const stripped = candidate.trim().split(/[?#]/, 1)[0] ?? "";
  if (stripped.length === 0) return undefined;
  const attempts = path.isAbsolute(stripped)
    ? [path.resolve(stripped)]
    : [
        ...(baseDir === undefined ? [] : [path.resolve(baseDir, stripped)]),
        path.resolve(canonicalRoot, stripped),
      ];
  for (const resolved of attempts) {
    if (resolved !== canonicalRoot && !resolved.startsWith(`${canonicalRoot}${path.sep}`)) {
      continue;
    }
    try {
      const canonicalFile = await realpath(resolved);
      if (
        canonicalFile !== canonicalRoot &&
        !canonicalFile.startsWith(`${canonicalRoot}${path.sep}`)
      ) {
        continue;
      }
      if (isProtectedSecretPath(canonicalFile)) continue;
      const info = await stat(canonicalFile);
      if (!info.isFile() || info.size === 0 || info.size > CANVAS_DESIGN_ASSET_MAX_BYTES) continue;
      const bytes = new Uint8Array(await readFile(canonicalFile));
      const mediaType = sniffGeneratedImageMediaType(bytes);
      if (mediaType === undefined) continue;
      const relativePath = path.relative(canonicalRoot, canonicalFile).split(path.sep).join("/");
      if (relativePath.length === 0 || relativePath.startsWith("..")) continue;
      return { relativePath, mediaType, bytes };
    } catch {
      // Try next candidate base directory; unresolved images stay untouched.
    }
  }
  return undefined;
}

async function rewriteWorkspaceImages(input: {
  readonly html: string;
  readonly workspaceRoot: string;
  readonly baseDir?: string;
  readonly mode: "preview" | "render";
}): Promise<{
  readonly html: string;
  readonly assets: ReadonlyArray<CanvasDesignAsset>;
  readonly warnings: ReadonlyArray<string>;
}> {
  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(path.resolve(input.workspaceRoot));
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
  const assetIdByRelPath = new Map<string, string>();
  const warnings: string[] = [];
  let totalBytes = 0;

  for (const raw of candidates) {
    const resolved = await readConfinedWorkspaceImage(raw, canonicalRoot, input.baseDir);
    if (resolved === undefined) {
      warnings.push(
        `Local image "${raw.slice(0, 120)}" could not be resolved inside the thread workspace.`,
      );
      continue;
    }
    if (input.mode === "preview") {
      if (totalBytes + resolved.bytes.length > CANVAS_DESIGN_ASSETS_MAX_BYTES) {
        warnings.push(`Local image "${raw.slice(0, 120)}" exceeded the inline image budget.`);
        continue;
      }
      totalBytes += resolved.bytes.length;
      replacements.set(
        raw,
        `data:${resolved.mediaType};base64,${Buffer.from(resolved.bytes).toString("base64")}`,
      );
      continue;
    }
    const existingId = assetIdByRelPath.get(resolved.relativePath);
    if (existingId !== undefined) {
      replacements.set(raw, `${CANVAS_DESIGN_ASSET_SCHEME}${existingId}`);
      continue;
    }
    if (assets.length >= CANVAS_MAX_DESIGN_ASSETS) {
      warnings.push(
        `Local image "${raw.slice(0, 120)}" exceeded the ${String(CANVAS_MAX_DESIGN_ASSETS)}-image limit per visual.`,
      );
      continue;
    }
    const assetId = `img-${String(assets.length + 1)}`;
    assetIdByRelPath.set(resolved.relativePath, assetId);
    assets.push({
      assetId: assetId as CanvasDesignAsset["assetId"],
      source: { kind: "project-file", path: resolved.relativePath },
    });
    replacements.set(raw, `${CANVAS_DESIGN_ASSET_SCHEME}${assetId}`);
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
        return `${lead}"${next}"${tail}`;
      },
    );

  return { html: rewritten, assets, warnings };
}

/**
 * Host-side capability adapter for `PlatformHtmlVisualHostPort`. Enforces
 * workspace-folder confinement when reading `.html` files and resolving local
 * workspace image references.
 */
export function createHtmlVisualHostPort(deps: HtmlVisualToolDeps): PlatformHtmlVisualHostPort {
  const sourceDirByHtml = new Map<string, string>();
  const rememberSourceDir = (html: string, dir: string) => {
    if (sourceDirByHtml.size >= 8) {
      const oldest = sourceDirByHtml.keys().next().value;
      if (oldest !== undefined) sourceDirByHtml.delete(oldest);
    }
    sourceDirByHtml.set(html, dir);
  };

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
      const resolved = path.isAbsolute(filePath)
        ? path.resolve(filePath)
        : path.resolve(root, filePath);
      if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
        return {
          ok: false,
          error: "invalid-input",
          message: "path must stay inside this thread's workspace folder.",
        };
      }
      try {
        const [canonicalRoot, canonicalFile] = await Promise.all([
          realpath(root),
          realpath(resolved),
        ]);
        if (
          canonicalFile !== canonicalRoot &&
          !canonicalFile.startsWith(`${canonicalRoot}${path.sep}`)
        ) {
          return {
            ok: false,
            error: "invalid-input",
            message: "path must stay inside this thread's workspace folder.",
          };
        }
        if (isProtectedSecretPath(canonicalFile)) {
          return {
            ok: false,
            error: "invalid-input",
            message: "path refers to a protected secret file.",
          };
        }
        const content = await readFile(canonicalFile, "utf8");
        if (content.trim().length === 0 || Buffer.byteLength(content, "utf8") > MAX_HTML_BYTES) {
          return {
            ok: false,
            error: "invalid-input",
            message: `HTML file must be 1 to ${MAX_HTML_BYTES} UTF-8 bytes.`,
          };
        }
        rememberSourceDir(content, path.dirname(canonicalFile));
        return { ok: true, html: content };
      } catch {
        return {
          ok: false,
          error: "invalid-input",
          message: `Could not read HTML file "${filePath}".`,
        };
      }
    },
    preview: async (input, signal) => {
      const baseDir = sourceDirByHtml.get(input.html);
      const resolved =
        deps.workspaceRoot === undefined
          ? { html: input.html, warnings: [] as ReadonlyArray<string> }
          : await rewriteWorkspaceImages({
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
    render: async (input, signal) => {
      const baseDir = sourceDirByHtml.get(input.html);
      const resolved =
        deps.workspaceRoot === undefined
          ? { html: input.html, assets: [] as ReadonlyArray<CanvasDesignAsset> }
          : await rewriteWorkspaceImages({
              html: input.html,
              workspaceRoot: deps.workspaceRoot,
              ...(baseDir === undefined ? {} : { baseDir }),
              mode: "render",
            });
      return deps.renderInlineHtml({
        ...input,
        html: resolved.html,
        ...(resolved.assets.length === 0 ? {} : { assets: resolved.assets }),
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
