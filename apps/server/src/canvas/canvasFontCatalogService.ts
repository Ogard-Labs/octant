import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  CANVAS_DESIGN_FONT_MAX_BYTES,
  CANVAS_DESIGN_FONTS_MAX_BYTES,
  CANVAS_MAX_DESIGN_RESOLVED_FONT_FACES,
  type CanvasDesignBlock,
  type CanvasDesignFontCatalogEntry,
  type CanvasDesignFontCatalogOutcome,
  type CanvasDesignFontDownloadOutcome,
  type CanvasDesignFontDownloadRequest,
  type CanvasDesignFontFaceResolution,
  type CanvasProvenance,
} from "@octant/contracts/canvas";
import {
  BUNDLED_DESIGN_FONTS,
  CURATED_GOOGLE_FONTS,
  normalizeGoogleFontFamily,
  sniffWoff2FontBytes,
} from "@octant/domain";
import type { CanvasDesignAssetPorts } from "./canvasDesignAssets";

const GOOGLE_FONTS_CSS_ORIGIN = "https://fonts.googleapis.com";
const GOOGLE_FONTS_STATIC_ORIGIN = "https://fonts.gstatic.com";
const FONT_FETCH_TIMEOUT_MS = 10_000;
const WOFF2_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

export interface CanvasFontCatalogServiceOptions {
  /** Directory where host-downloaded Google Font `.woff2` caches live. */
  readonly cacheDir: string;
  /** Optional fetch implementation for tests. */
  readonly fetch?: typeof globalThis.fetch;
}

export interface CanvasFontCatalogService {
  listCatalog(): Promise<CanvasDesignFontCatalogOutcome>;
  downloadGoogleFont(
    request: CanvasDesignFontDownloadRequest,
  ): Promise<CanvasDesignFontDownloadOutcome>;
  resolveDesignFonts(
    block: Pick<CanvasDesignBlock, "fonts">,
    provenance: Pick<CanvasProvenance, "mode" | "projectId" | "threadId">,
    ports?: Pick<CanvasDesignAssetPorts, "projectFile">,
  ): Promise<ReadonlyArray<CanvasDesignFontFaceResolution>>;
}

interface CachedFontFace {
  readonly family: string;
  readonly weight: string;
  readonly style: "normal" | "italic";
  readonly data: string;
}

interface CachedGoogleFontRecord {
  readonly family: string;
  readonly faces: ReadonlyArray<CachedFontFace>;
}

function familySlug(family: string): string {
  return family
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function cacheFileName(family: string, weights: ReadonlyArray<number>, italic: boolean): string {
  const slug = familySlug(family);
  const w = [...new Set(weights)].sort((a, b) => a - b).join("-");
  return `${slug}__${w}${italic ? "__ital" : ""}.json`;
}

function buildGoogleFontsCssUrl(
  family: string,
  weights: ReadonlyArray<number>,
  italic: boolean,
): string {
  const sorted = [...new Set(weights)].sort((a, b) => a - b);
  const encodedFamily = encodeURIComponent(family).replaceAll("%20", "+");
  if (italic) {
    const tuples = [
      ...sorted.map((w) => `0,${String(w)}`),
      ...sorted.map((w) => `1,${String(w)}`),
    ].join(";");
    return `${GOOGLE_FONTS_CSS_ORIGIN}/css2?family=${encodedFamily}:ital,wght@${tuples}&display=swap`;
  }
  return `${GOOGLE_FONTS_CSS_ORIGIN}/css2?family=${encodedFamily}:wght@${sorted.join(";")}&display=swap`;
}

interface ParsedCssFontFace {
  readonly style: "normal" | "italic";
  readonly weight: string;
  readonly url: string;
  readonly isLatin: boolean;
}

function parseGoogleFontsCss(css: string): ReadonlyArray<ParsedCssFontFace> {
  const faces: ParsedCssFontFace[] = [];
  const blockRegex = /@font-face\s*\{([^}]*)\}/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(css)) !== null) {
    const body = match[1] ?? "";
    const styleMatch = /font-style\s*:\s*(normal|italic)/i.exec(body);
    const weightMatch = /font-weight\s*:\s*([0-9\s]+)/i.exec(body);
    const urlMatch =
      /url\(\s*["']?(https:\/\/fonts\.gstatic\.com\/[^"')\s]+\.woff2)["']?\s*\)/i.exec(body);
    if (urlMatch === null || urlMatch[1] === undefined) continue;
    const unicodeRange = /unicode-range\s*:\s*([^;]+)/i.exec(body)?.[1] ?? "";
    const isLatin =
      unicodeRange.length === 0 ||
      /U\+0000-00FF/i.test(unicodeRange) ||
      /U\+0020-007F/i.test(unicodeRange);
    faces.push({
      style: styleMatch?.[1]?.toLowerCase() === "italic" ? "italic" : "normal",
      weight: (weightMatch?.[1] ?? "400").trim().replace(/\s+/g, " "),
      url: urlMatch[1],
      isLatin,
    });
  }
  return faces;
}

async function fetchBoundedBytes(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  expectedOrigin: string,
  maxBytes: number,
  headers?: Readonly<Record<string, string>>,
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: string }
> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "Invalid font URL." };
  }
  if (parsed.origin !== expectedOrigin || parsed.protocol !== "https:") {
    return { ok: false, reason: `Font host "${parsed.origin}" is not allowed.` };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FONT_FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(parsed.toString(), {
      method: "GET",
      redirect: "error",
      signal: controller.signal,
      ...(headers === undefined ? {} : { headers }),
    });
    if (!response.ok) {
      return { ok: false, reason: `Google Fonts returned HTTP ${String(response.status)}.` };
    }
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > maxBytes) {
      return { ok: false, reason: "Downloaded font exceeds the host size limit." };
    }
    return { ok: true, bytes: new Uint8Array(arrayBuffer) };
  } catch (error) {
    return {
      ok: false,
      reason:
        error instanceof Error && error.name === "AbortError"
          ? "Google Fonts request timed out."
          : "Could not reach Google Fonts.",
    };
  } finally {
    clearTimeout(timer);
  }
}

export function createCanvasFontCatalogService(
  options: CanvasFontCatalogServiceOptions,
): CanvasFontCatalogService {
  const fetchImpl = options.fetch ?? globalThis.fetch;

  async function readCachedFamilies(): Promise<Map<string, string>> {
    const bySlug = new Map<string, string>();
    try {
      const files = await readdir(options.cacheDir);
      for (const file of files) {
        if (!file.endsWith(".json")) continue;
        const slug = file.split("__")[0];
        if (slug === undefined || slug.length === 0 || bySlug.has(slug)) continue;
        try {
          const parsed = JSON.parse(await readFile(join(options.cacheDir, file), "utf8")) as {
            family?: unknown;
          };
          if (typeof parsed.family === "string" && parsed.family.length > 0) {
            bySlug.set(slug, parsed.family);
          }
        } catch {
          continue;
        }
      }
    } catch {
      return bySlug;
    }
    return bySlug;
  }

  async function downloadGoogleFont(
    request: CanvasDesignFontDownloadRequest,
  ): Promise<CanvasDesignFontDownloadOutcome> {
    const family = normalizeGoogleFontFamily(request.family);
    if (family === undefined) {
      return { kind: "unavailable", reason: "Font family name is invalid." };
    }
    const weights =
      request.weights !== undefined && request.weights.length > 0
        ? [...new Set(request.weights)].slice(0, 9)
        : [400, 600, 700];
    const italic = request.italic === true;
    const cachePath = join(options.cacheDir, cacheFileName(family, weights, italic));

    try {
      const cachedRaw = await readFile(cachePath, "utf8");
      const cached = JSON.parse(cachedRaw) as CachedGoogleFontRecord;
      if (Array.isArray(cached.faces) && cached.faces.length > 0) {
        return {
          kind: "ready",
          family,
          cached: true,
          faces: cached.faces.map((face) => ({
            family,
            status: "resolved" as const,
            weight: face.weight,
            style: face.style,
            mediaType: "font/woff2" as const,
            data: face.data,
          })),
        };
      }
    } catch {
      // Cache miss; fetch from Google Fonts below.
    }

    const cssUrl = buildGoogleFontsCssUrl(family, weights, italic);
    const cssFetch = await fetchBoundedBytes(
      fetchImpl,
      cssUrl,
      GOOGLE_FONTS_CSS_ORIGIN,
      256 * 1024,
      {
        "User-Agent": WOFF2_USER_AGENT,
        Accept: "text/css,*/*;q=0.1",
      },
    );
    if (!cssFetch.ok) {
      return { kind: "unavailable", reason: cssFetch.reason };
    }
    const cssText = new TextDecoder().decode(cssFetch.bytes);
    const parsedFaces = parseGoogleFontsCss(cssText);
    if (parsedFaces.length === 0) {
      return {
        kind: "unavailable",
        reason: `No WOFF2 font faces were found on Google Fonts for "${family}".`,
      };
    }

    // Prefer latin faces, deduplicating by (style, weight) so each weight loads once.
    const selectedByKey = new Map<string, ParsedCssFontFace>();
    for (const face of parsedFaces) {
      const key = `${face.style}:${face.weight}`;
      const existing = selectedByKey.get(key);
      if (existing === undefined || (!existing.isLatin && face.isLatin)) {
        selectedByKey.set(key, face);
      }
    }

    const resolvedFaces: CachedFontFace[] = [];
    let totalBytes = 0;
    for (const face of Array.from(selectedByKey.values()).slice(0, 12)) {
      const remaining = CANVAS_DESIGN_FONTS_MAX_BYTES - totalBytes;
      if (remaining <= 0) break;
      const maxForFace = Math.min(CANVAS_DESIGN_FONT_MAX_BYTES, remaining);
      const fetched = await fetchBoundedBytes(
        fetchImpl,
        face.url,
        GOOGLE_FONTS_STATIC_ORIGIN,
        maxForFace,
      );
      if (!fetched.ok) continue;
      if (!sniffWoff2FontBytes(fetched.bytes)) continue;
      totalBytes += fetched.bytes.byteLength;
      resolvedFaces.push({
        family,
        weight: face.weight,
        style: face.style,
        data: Buffer.from(fetched.bytes).toString("base64"),
      });
    }

    if (resolvedFaces.length === 0) {
      return {
        kind: "unavailable",
        reason: `Could not download valid WOFF2 files for "${family}".`,
      };
    }

    try {
      await mkdir(options.cacheDir, { recursive: true });
      const tmp = join(options.cacheDir, `.font-${randomUUID()}.tmp`);
      const record: CachedGoogleFontRecord = { family, faces: resolvedFaces };
      await writeFile(tmp, JSON.stringify(record), "utf8");
      await rename(tmp, cachePath);
    } catch {
      // Cache write failure is non-fatal; still return the verified downloaded faces.
    }

    return {
      kind: "ready",
      family,
      cached: false,
      faces: resolvedFaces.map((face) => ({
        family,
        status: "resolved" as const,
        weight: face.weight,
        style: face.style,
        mediaType: "font/woff2" as const,
        data: face.data,
      })),
    };
  }

  return {
    async listCatalog(): Promise<CanvasDesignFontCatalogOutcome> {
      const cached = await readCachedFamilies();
      const entries: CanvasDesignFontCatalogEntry[] = [];
      const seenSlugs = new Set<string>();
      for (const preset of BUNDLED_DESIGN_FONTS) {
        seenSlugs.add(familySlug(preset.family));
        entries.push({
          family: preset.family,
          category: preset.category,
          source: "bundled",
          cached: true,
        });
      }
      for (const preset of CURATED_GOOGLE_FONTS) {
        const slug = familySlug(preset.family);
        seenSlugs.add(slug);
        entries.push({
          family: preset.family,
          category: preset.category,
          source: "google-font",
          cached: cached.has(slug),
        });
      }
      for (const [slug, family] of cached) {
        if (seenSlugs.has(slug)) continue;
        entries.push({
          family,
          category: "sans",
          source: "google-font",
          cached: true,
        });
      }
      return { kind: "ready", fonts: entries.slice(0, 128) };
    },

    downloadGoogleFont,

    async resolveDesignFonts(block, provenance, ports) {
      const declared = block.fonts ?? [];
      if (declared.length === 0) return [];
      const results: CanvasDesignFontFaceResolution[] = [];
      let totalSpent = 0;

      for (const font of declared) {
        if (results.length >= CANVAS_MAX_DESIGN_RESOLVED_FONT_FACES) break;
        const remaining = CANVAS_DESIGN_FONTS_MAX_BYTES - totalSpent;
        if (remaining <= 0) {
          results.push({
            family: font.family,
            status: "unavailable",
            reason: "design-budget",
          });
          continue;
        }
        if (font.source.kind === "project-file") {
          if (provenance.mode === "chat" || provenance.projectId === null || ports === undefined) {
            results.push({ family: font.family, status: "unavailable", reason: "refused" });
            continue;
          }
          const maxBytes = Math.min(CANVAS_DESIGN_FONT_MAX_BYTES, remaining);
          const read = await ports.projectFile({
            mode: provenance.mode,
            projectId: String(provenance.projectId),
            threadId: String(provenance.threadId),
            path: font.source.path,
            maximumBytes: maxBytes,
          });
          if (read.status === "unavailable") {
            results.push({
              family: font.family,
              status: "unavailable",
              reason:
                read.reason === "too-large" && maxBytes < CANVAS_DESIGN_FONT_MAX_BYTES
                  ? "design-budget"
                  : read.reason,
            });
            continue;
          }
          if (!sniffWoff2FontBytes(read.bytes)) {
            results.push({ family: font.family, status: "unavailable", reason: "not-an-image" });
            continue;
          }
          totalSpent += read.bytes.byteLength;
          results.push({
            family: font.family,
            status: "resolved",
            weight: font.source.weight ?? "100 900",
            style: font.source.style ?? "normal",
            mediaType: "font/woff2",
            data: Buffer.from(read.bytes).toString("base64"),
          });
          continue;
        }

        const downloaded = await downloadGoogleFont({
          family: font.family,
          ...(font.source.weights === undefined ? {} : { weights: font.source.weights }),
          ...(font.source.italic === undefined ? {} : { italic: font.source.italic }),
        });
        if (downloaded.kind !== "ready") {
          results.push({ family: font.family, status: "unavailable", reason: "missing" });
          continue;
        }
        for (const face of downloaded.faces) {
          if (results.length >= CANVAS_MAX_DESIGN_RESOLVED_FONT_FACES) break;
          if (face.status !== "resolved") continue;
          const approxBytes = Math.ceil((face.data.length * 3) / 4);
          if (totalSpent + approxBytes > CANVAS_DESIGN_FONTS_MAX_BYTES) break;
          totalSpent += approxBytes;
          results.push(face);
        }
      }
      return results;
    },
  };
}
