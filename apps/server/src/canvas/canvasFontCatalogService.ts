import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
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
  type CanvasFrameTheme,
  type CanvasProvenance,
} from "@octant/contracts/canvas";
import {
  BUNDLED_DESIGN_FONTS,
  CURATED_GOOGLE_FONTS,
  normalizeGoogleFontFamily,
  referencedBundledDesignFonts,
  sniffWoff2FontBytes,
} from "@octant/domain";
import {
  canvasFontFaceName,
  canvasFontFaceOf,
  canvasFontFileName,
  isCanvasFontFaceOf,
  type CanvasFontFace,
} from "@octant/domain/canvas-enclosures";
import type { CanvasDesignAssetPorts } from "./canvasDesignAssets";
import { canvasShown, type CanvasEnclosedCopies, type CanvasShown } from "./canvasEnclosedCopies";
import type { CanvasGoogleFont } from "./canvasEnclosureCollector";

export type CanvasDesignFontResolutionTarget = Pick<CanvasDesignBlock, "fonts"> &
  Partial<Pick<CanvasDesignBlock, "styles" | "frames" | "brand" | "theme" | "size">> & {
    /** The theme a themed design is drawn in, such as its Canvas's look. */
    readonly frameTheme?: CanvasFrameTheme | undefined;
  };

interface BundledFontFileSpec {
  readonly pkg: string;
  readonly fileName: string;
  readonly weight: string;
  readonly style: "normal" | "italic";
}

const GEIST_FILES: ReadonlyArray<BundledFontFileSpec> = [
  { pkg: "geist", fileName: "geist-latin-wght-normal.woff2", weight: "100 900", style: "normal" },
];
const GEIST_MONO_FILES: ReadonlyArray<BundledFontFileSpec> = [
  {
    pkg: "geist-mono",
    fileName: "geist-mono-latin-wght-normal.woff2",
    weight: "100 900",
    style: "normal",
  },
];

const BUNDLED_FONT_FILES: Readonly<Record<string, ReadonlyArray<BundledFontFileSpec>>> = {
  // The plain names a look's brand uses for the Geist faces.
  geist: GEIST_FILES,
  "geist mono": GEIST_MONO_FILES,
  "geist variable": [
    {
      pkg: "geist",
      fileName: "geist-latin-wght-normal.woff2",
      weight: "100 900",
      style: "normal",
    },
  ],
  "geist mono variable": [
    {
      pkg: "geist-mono",
      fileName: "geist-mono-latin-wght-normal.woff2",
      weight: "100 900",
      style: "normal",
    },
  ],
  fraunces: [
    {
      pkg: "fraunces",
      fileName: "fraunces-latin-wght-normal.woff2",
      weight: "100 900",
      style: "normal",
    },
    {
      pkg: "fraunces",
      fileName: "fraunces-latin-wght-italic.woff2",
      weight: "100 900",
      style: "italic",
    },
  ],
  "fraunces variable": [
    {
      pkg: "fraunces",
      fileName: "fraunces-latin-wght-normal.woff2",
      weight: "100 900",
      style: "normal",
    },
    {
      pkg: "fraunces",
      fileName: "fraunces-latin-wght-italic.woff2",
      weight: "100 900",
      style: "italic",
    },
  ],
  "plus jakarta sans": [
    {
      pkg: "plus-jakarta-sans",
      fileName: "plus-jakarta-sans-latin-wght-normal.woff2",
      weight: "200 800",
      style: "normal",
    },
    {
      pkg: "plus-jakarta-sans",
      fileName: "plus-jakarta-sans-latin-wght-italic.woff2",
      weight: "200 800",
      style: "italic",
    },
  ],
  "plus jakarta sans variable": [
    {
      pkg: "plus-jakarta-sans",
      fileName: "plus-jakarta-sans-latin-wght-normal.woff2",
      weight: "200 800",
      style: "normal",
    },
    {
      pkg: "plus-jakarta-sans",
      fileName: "plus-jakarta-sans-latin-wght-italic.woff2",
      weight: "200 800",
      style: "italic",
    },
  ],
};

const bundledWoff2Cache = new Map<string, string | null>();
const moduleRequire = createRequire(import.meta.url);

async function readBundledWoff2Base64(spec: BundledFontFileSpec): Promise<string | undefined> {
  const cached = bundledWoff2Cache.get(spec.fileName);
  if (cached !== undefined) return cached ?? undefined;
  const candidates: string[] = [
    join(dirname(fileURLToPath(import.meta.url)), "canvas-fonts", spec.fileName),
  ];
  try {
    candidates.push(
      moduleRequire.resolve(`@fontsource-variable/${spec.pkg}/files/${spec.fileName}`),
    );
  } catch {
    // Packaged runtimes ship copied WOFF2 files beside the server bundle rather than node_modules.
  }
  for (const candidate of candidates) {
    try {
      const bytes = new Uint8Array(await readFile(candidate));
      if (!sniffWoff2FontBytes(bytes)) continue;
      const encoded = Buffer.from(bytes).toString("base64");
      bundledWoff2Cache.set(spec.fileName, encoded);
      return encoded;
    } catch {
      // Try next location.
    }
  }
  bundledWoff2Cache.set(spec.fileName, null);
  return undefined;
}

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
  /** Told once a font that was not here before is kept here. */
  readonly onDownloaded?: () => void;
}

export interface CanvasFontCatalogService {
  listCatalog(): Promise<CanvasDesignFontCatalogOutcome>;
  downloadGoogleFont(
    request: CanvasDesignFontDownloadRequest,
  ): Promise<CanvasDesignFontDownloadOutcome>;
  /** `copies` are what is kept with the artifact of what this version shows. */
  resolveDesignFonts(
    block: CanvasDesignFontResolutionTarget,
    provenance: Pick<CanvasProvenance, "mode" | "projectId" | "threadId"> | undefined,
    ports?: Pick<CanvasDesignAssetPorts, "projectFile">,
    copies?: CanvasEnclosedCopies,
  ): Promise<ReadonlyArray<CanvasDesignFontFaceResolution>>;
  /** The faces of a Google font that were downloaded to this computer. */
  downloadedFaces(
    font: Pick<CanvasGoogleFont, "family" | "italic" | "weights">,
  ): Promise<ReadonlyArray<CanvasFontFace & { readonly bytes: Uint8Array }>>;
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

interface ParsedCacheFileName {
  readonly slug: string;
  readonly weights: ReadonlyArray<number>;
  readonly italic: boolean;
}

function parseCacheFileName(fileName: string): ParsedCacheFileName | undefined {
  if (!fileName.endsWith(".json")) return undefined;
  const parts = fileName.slice(0, -".json".length).split("__");
  if (parts.length !== 2 && parts.length !== 3) return undefined;
  if (parts.length === 3 && parts[2] !== "ital") return undefined;
  const slug = parts[0];
  const weightSpec = parts[1];
  if (
    slug === undefined ||
    slug.length === 0 ||
    weightSpec === undefined ||
    weightSpec.length === 0
  ) {
    return undefined;
  }
  const tokens = weightSpec.split("-");
  const weights: number[] = [];
  for (const token of tokens) {
    if (!/^\d+$/.test(token)) return undefined;
    weights.push(Number(token));
  }
  return { slug, weights, italic: parts.length === 3 };
}

/** What Google is asked for, where a font may name no weights. */
function askedWeights(weights: ReadonlyArray<number> | undefined): ReadonlyArray<number> {
  return weights !== undefined && weights.length > 0
    ? [...new Set(weights)].slice(0, 9)
    : [400, 600, 700];
}

/** The faces of a Google font that came along with an artifact, and whether more may come. */
async function facesThatCameAlong(
  font: Pick<CanvasGoogleFont, "family" | "italic" | "weights">,
  copies: CanvasEnclosedCopies,
): Promise<{ readonly faces: ReadonlyArray<CachedFontFace>; readonly isOnItsWay: boolean }> {
  const { family } = font;
  const faces: CachedFontFace[] = [];
  const found = [...copies.names()].flatMap((name) => {
    const face = canvasFontFaceOf(name, family);
    return face !== undefined && isCanvasFontFaceOf(font, face)
      ? [{ face, copy: copies.find(name) }]
      : [];
  });
  for (const { copy, face } of found) {
    const bytes = copy?.status === "here" ? await copies.read(copy.sha256) : undefined;
    if (bytes === undefined || !sniffWoff2FontBytes(bytes)) continue;
    faces.push({ family, ...face, data: Buffer.from(bytes).toString("base64") });
  }
  // Before the other computer has said which faces there are, none has a name yet.
  const isOnItsWay =
    found.length === 0
      ? copies.find(canvasFontFaceName(family, { weight: "400", style: "normal" }))?.status ===
        "comes"
      : found.some(({ copy }) => copy?.status === "comes");
  return { faces, isOnItsWay };
}

function faceMatchesRequestedWeights(
  faceWeight: string,
  requestedWeights: ReadonlySet<number>,
): boolean {
  const trimmed = faceWeight.trim();
  if (/^\d+$/.test(trimmed)) {
    return requestedWeights.has(Number(trimmed));
  }
  const range = /^(\d+)\s+(\d+)$/.exec(trimmed);
  if (range !== null && range[1] !== undefined && range[2] !== undefined) {
    const min = Number(range[1]);
    const max = Number(range[2]);
    for (const weight of requestedWeights) {
      if (weight >= min && weight <= max) return true;
    }
    return false;
  }
  return true;
}

function parseCachedFaces(
  raw: string,
  expectedFamily: string,
): ReadonlyArray<CachedFontFace> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const record = parsed as Partial<CachedGoogleFontRecord>;
  if (
    typeof record.family !== "string" ||
    record.family.toLowerCase() !== expectedFamily.toLowerCase() ||
    !Array.isArray(record.faces)
  ) {
    return undefined;
  }
  const valid: CachedFontFace[] = [];
  for (const candidate of record.faces) {
    if (
      typeof candidate === "object" &&
      candidate !== null &&
      typeof candidate.weight === "string" &&
      (candidate.style === "normal" || candidate.style === "italic") &&
      typeof candidate.data === "string" &&
      candidate.data.length > 0
    ) {
      valid.push({
        family: expectedFamily,
        weight: candidate.weight,
        style: candidate.style,
        data: candidate.data,
      });
    }
  }
  return valid.length > 0 ? valid : undefined;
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
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FONT_FETCH_TIMEOUT_MS);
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
    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader !== null) {
      const declaredLength = Number(contentLengthHeader);
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        await response.body?.cancel().catch(() => undefined);
        controller.abort();
        return { ok: false, reason: "Downloaded font exceeds the host size limit." };
      }
    }
    if (response.body !== null) {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          const step = await reader.read();
          if (step.done) break;
          if (step.value === undefined || step.value.byteLength === 0) continue;
          total += step.value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            controller.abort();
            return { ok: false, reason: "Downloaded font exceeds the host size limit." };
          }
          chunks.push(step.value);
        }
      } finally {
        reader.releaseLock();
      }
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return { ok: true, bytes };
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
        timedOut || (error instanceof Error && error.name === "AbortError")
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

  async function readCachedGoogleFont(
    family: string,
    weights: ReadonlyArray<number>,
    italic: boolean,
  ): Promise<ReadonlyArray<CachedFontFace> | undefined> {
    const sortedWeights = [...new Set(weights)].sort((a, b) => a - b);
    const requestedSet = new Set(sortedWeights);
    const exactPath = join(options.cacheDir, cacheFileName(family, sortedWeights, italic));
    try {
      const exactRaw = await readFile(exactPath, "utf8");
      const exactFaces = parseCachedFaces(exactRaw, family);
      if (exactFaces !== undefined) return exactFaces;
    } catch {
      // Fall through to superset lookup across cached entries for this family.
    }

    const slug = familySlug(family);
    let files: ReadonlyArray<string>;
    try {
      files = await readdir(options.cacheDir);
    } catch {
      return undefined;
    }
    const candidates: Array<{
      readonly file: string;
      readonly parsed: ParsedCacheFileName;
    }> = [];
    for (const file of files) {
      const parsed = parseCacheFileName(file);
      if (parsed === undefined || parsed.slug !== slug) continue;
      if (italic && !parsed.italic) continue;
      const availableWeights = new Set(parsed.weights);
      if (!sortedWeights.every((weight) => availableWeights.has(weight))) continue;
      candidates.push({ file, parsed });
    }
    candidates.sort((a, b) => {
      const italicDiff = Number(a.parsed.italic !== italic) - Number(b.parsed.italic !== italic);
      if (italicDiff !== 0) return italicDiff;
      const weightDiff = a.parsed.weights.length - b.parsed.weights.length;
      if (weightDiff !== 0) return weightDiff;
      return a.file.localeCompare(b.file);
    });
    for (const candidate of candidates) {
      try {
        const raw = await readFile(join(options.cacheDir, candidate.file), "utf8");
        const faces = parseCachedFaces(raw, family);
        if (faces === undefined) continue;
        const matched = faces.filter(
          (face) =>
            (italic || face.style === "normal") &&
            faceMatchesRequestedWeights(face.weight, requestedSet),
        );
        if (matched.length > 0) return matched;
      } catch {
        continue;
      }
    }
    return undefined;
  }

  async function downloadGoogleFont(
    request: CanvasDesignFontDownloadRequest,
  ): Promise<CanvasDesignFontDownloadOutcome> {
    const family = normalizeGoogleFontFamily(request.family);
    if (family === undefined) {
      return { kind: "unavailable", reason: "Font family name is invalid." };
    }
    const weights = askedWeights(request.weights);
    const italic = request.italic === true;
    const cachePath = join(options.cacheDir, cacheFileName(family, weights, italic));

    const cachedFaces = await readCachedGoogleFont(family, weights, italic);
    if (cachedFaces !== undefined) {
      return {
        kind: "ready",
        family,
        cached: true,
        faces: cachedFaces.map((face) => ({
          family,
          status: "resolved" as const,
          weight: face.weight,
          style: face.style,
          mediaType: "font/woff2" as const,
          data: face.data,
        })),
      };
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
      options.onDownloaded?.();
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

    async downloadedFaces({ family, italic, weights }) {
      const faces = await readCachedGoogleFont(family, askedWeights(weights), italic);
      return (faces ?? []).map(({ data, style, weight }) => ({
        weight,
        style,
        bytes: new Uint8Array(Buffer.from(data, "base64")),
      }));
    },

    async resolveDesignFonts(block, provenance, ports, copies) {
      const declared = block.fonts ?? [];
      const referencedBundled = referencedBundledDesignFonts(block);
      if (declared.length === 0 && referencedBundled.length === 0) return [];
      const results: CanvasDesignFontFaceResolution[] = [];
      let totalSpent = 0;
      const declaredFamiliesLower = new Set(declared.map((font) => font.family.toLowerCase()));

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
          const { path, style, weight } = font.source;
          const maximumBytes = Math.min(CANVAS_DESIGN_FONT_MAX_BYTES, remaining);
          const tooLarge =
            maximumBytes < CANVAS_DESIGN_FONT_MAX_BYTES ? "design-budget" : "too-large";
          const refuses = (bytes: Uint8Array) => {
            if (bytes.byteLength > maximumBytes) return tooLarge;
            return sniffWoff2FontBytes(bytes) ? undefined : "not-an-image";
          };
          const live = async (): Promise<CanvasShown> => {
            if (
              provenance === undefined ||
              provenance.mode === THREAD_ROUTE.text ||
              provenance.projectId === null ||
              ports === undefined
            ) {
              return { status: "unavailable", reason: "refused" };
            }
            const read = await ports.projectFile({
              mode: provenance.mode,
              projectId: String(provenance.projectId),
              threadId: String(provenance.threadId),
              path,
              maximumBytes,
            });
            if (read.status === "unavailable") {
              return { ...read, reason: read.reason === "too-large" ? tooLarge : read.reason };
            }
            const reason = refuses(read.bytes);
            return reason === undefined ? read : { status: "unavailable", reason };
          };
          const shown = await canvasShown({
            name: canvasFontFileName(path),
            copies,
            live,
            refuses,
          });
          if (shown.status === "unavailable") {
            results.push({ family: font.family, ...shown });
            continue;
          }
          totalSpent += shown.bytes.byteLength;
          results.push({
            family: font.family,
            status: "resolved",
            weight: weight ?? "100 900",
            style: style ?? "normal",
            mediaType: "font/woff2",
            data: Buffer.from(shown.bytes).toString("base64"),
          });
          continue;
        }

        // Reads, previews, exports, and Plan mode resolve Google Fonts from the
        // local cache only so no unconsented outbound network call or cache write
        // ever runs outside explicit host-person POST /api/canvas/fonts/download.
        const family = normalizeGoogleFontFamily(font.family);
        if (family === undefined) {
          results.push({ family: font.family, status: "unavailable", reason: "missing" });
          continue;
        }
        const { weights } = font.source;
        const italic = font.source.italic === true;
        const cachedFaces = await readCachedGoogleFont(family, askedWeights(weights), italic);
        const along =
          cachedFaces === undefined && copies !== undefined
            ? await facesThatCameAlong({ family, italic, weights }, copies)
            : undefined;
        const faces = cachedFaces ?? along?.faces ?? [];
        if (faces.length === 0 || along?.isOnItsWay === true) {
          results.push({
            family: font.family,
            status: "unavailable",
            reason: "missing",
            ...(along?.isOnItsWay === true ? { onItsWay: true as const } : {}),
          });
        }
        for (const face of faces) {
          if (results.length >= CANVAS_MAX_DESIGN_RESOLVED_FONT_FACES) break;
          const approxBytes = Math.ceil((face.data.length * 3) / 4);
          if (totalSpent + approxBytes > CANVAS_DESIGN_FONTS_MAX_BYTES) break;
          totalSpent += approxBytes;
          results.push({
            family,
            status: "resolved",
            weight: face.weight,
            style: face.style,
            mediaType: "font/woff2",
            data: face.data,
          });
        }
      }
      for (const family of referencedBundled) {
        if (results.length >= CANVAS_MAX_DESIGN_RESOLVED_FONT_FACES) break;
        const lower = family.toLowerCase();
        if (declaredFamiliesLower.has(lower)) continue;
        const specs = BUNDLED_FONT_FILES[lower];
        if (specs === undefined) continue;
        for (const spec of specs) {
          if (results.length >= CANVAS_MAX_DESIGN_RESOLVED_FONT_FACES) break;
          const data = await readBundledWoff2Base64(spec);
          if (data === undefined) continue;
          const approxBytes = Math.ceil((data.length * 3) / 4);
          if (totalSpent + approxBytes > CANVAS_DESIGN_FONTS_MAX_BYTES) break;
          totalSpent += approxBytes;
          results.push({
            family,
            status: "resolved",
            weight: spec.weight,
            style: spec.style,
            mediaType: "font/woff2",
            data,
          });
        }
      }
      return results;
    },
  };
}
