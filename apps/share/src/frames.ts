import {
  CANVAS_DESIGN_VIEWPORT,
  CANVAS_MAX_DECK_BUILDS,
  canvasDeckBuildStyles,
  type CanvasStaticExportBlock,
  DESIGN_FRAME_KIT,
  type CanvasShareImage,
  canvasLookFaceRules,
  defaultWorkspaceFrameTheme,
  designBrandStyleTags,
  withDrawnDesignAssetAddresses,
} from "./shareKit.ts";
import { FRAME_FACE_PREFIX, faceResponse } from "./look.ts";
import type { ServiceContext } from "./context.ts";
import { escapeHtml } from "./render.ts";
import { carriedImageResponse } from "./images.ts";
import { loadShareKit, shareRunBlocker } from "./kit.ts";
import {
  frameImageTokenIsValid,
  isFrameTokenStructurallyLive,
  mintFrameImageToken,
  readFrameToken,
  type FrameMode,
} from "./tokens.ts";

type DesignBlock = Extract<CanvasStaticExportBlock, { readonly kind: "design" }>;

const FRAME_HEADERS = {
  "x-robots-tag": "noindex, nofollow, noarchive",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
} as const;

/**
 * The policy a static frame is served under: no script, nothing loaded but
 * inline style, data images, and the share's own images under `images`, the
 * path prefix of this frame's image route.
 */
export function staticFramePolicy(publicOrigin: string, images = "", faces = ""): string {
  return `sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:${images === "" ? "" : ` ${images}`}; font-src data:${faces === "" ? "" : ` ${faces}`}; base-uri 'none'; form-action 'none'; frame-ancestors ${publicOrigin}`;
}

/**
 * The policy a running frame is served under: script allowed, the network
 * not, except the share's own images under `images`, this frame's image
 * route, which answers only for the images the share carries.
 */
export function runningFramePolicy(publicOrigin: string, images = ""): string {
  return `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:${images === "" ? "" : ` ${images}`}; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors ${publicOrigin}`;
}

// One frame shown at a time on a device size: the one the address names, the
// one holding the section it names, or else the first, which holds its
// children's margins. A document shows every frame in order.
const DEVICE_FRAME_RULES = [
  "html, body { margin: 0; min-height: 100%; }",
  ".octant-frame { display: none; min-height: 100vh; }",
  ".octant-frame:target, .octant-frame:has(:target) { display: flow-root; }",
  "body:not(:has(.octant-frame:target, .octant-frame :target)) .octant-frame[data-start] { display: flow-root; }",
].join("\n");
const DOCUMENT_FRAME_RULES = [
  "html, body { margin: 0; }",
  "body { display: flow-root; }",
  ".octant-frame { display: block; }",
].join("\n");
/**
 * A document drawn from a frame the address names, as a deck slide names
 * one: that frame alone, as the app's host draws it, rather than the
 * document's first frame with the named one somewhere below what the slide
 * shows.
 */
const SOLE_DOCUMENT_FRAME_RULE = ".octant-frame:not([data-start]) { display: none; }";
const UNTHEMED_PAGE = "html { color-scheme: light; background: white; color: black; }";

// The workspace tokens the frame kit reads, with the values of the default
// theme. A shared design is handed no window's tokens, so a themed frame is
// drawn in these and follows the viewer's light or dark setting.
const THEME_SHARED = [
  "--oct-font-body: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  "--oct-font-mono: ui-monospace, 'SF Mono', Menlo, monospace",
  "--oct-text-xs: 0.75rem",
  "--oct-text-sm: 0.8125rem",
  "--oct-text-base: 1rem",
  "--oct-text-lg: 1.125rem",
  "--oct-text-xl: 1.375rem",
  "--oct-text-2xl: 1.75rem",
  "--oct-text-3xl: 2.25rem",
  "--oct-leading-body: 1.6",
  "--oct-leading-tight: 1.2",
  "--oct-leading-heading: 1.25",
  "--oct-leading-snug: 1.4",
  "--oct-leading-code: 1.5",
  "--oct-weight-medium: 500",
  "--oct-weight-strong: 600",
  "--oct-tracking-tight: -0.02em",
  "--oct-tracking-snug: -0.01em",
  "--oct-tracking-wide: 0.04em",
  "--oct-space-1: 0.25rem",
  "--oct-space-2: 0.5rem",
  "--oct-space-3: 0.75rem",
  "--oct-space-4: 1rem",
  "--oct-space-6: 1.5rem",
  "--oct-space-8: 2rem",
  "--oct-radius-sm: 4px",
  "--oct-radius-md: 8px",
  "--oct-radius-pill: 999px",
];
/**
 * A design's chart series, as the app draws them in each mode, so a chart in a
 * design keeps its colours on a link. None is the warning tone's orange.
 */
function chartSeries(scheme: "light" | "dark"): ReadonlyArray<string> {
  return defaultWorkspaceFrameTheme(scheme)
    .tokens.filter(([name]) => name.startsWith("--oct-series-"))
    .map(([name, value]) => `${name}: ${value}`);
}

const THEME_LIGHT = [
  "--oct-bg: #ffffff",
  "--oct-surface: #f6f6f7",
  "--oct-surface-warm: #f3f1ee",
  "--oct-fg: #1b1b1d",
  "--oct-fg-2: #3a3a3e",
  "--oct-fg-soft: #55555b",
  "--oct-muted: #6b6b72",
  "--oct-meta: #6b6b72",
  "--oct-border: #cfcfd4",
  "--oct-border-soft: #e4e4e8",
  "--oct-selection: #dbe7ff",
  "--oct-accent: #2f5fd0",
  "--oct-accent-fg: #2f5fd0",
  "--oct-accent-on: #ffffff",
  "--oct-accent-soft: #e6eefc",
  "--oct-success: #1f7a4d",
  "--oct-success-fg: #1f7a4d",
  "--oct-success-soft: #e3f4ea",
  "--oct-warn: #a86400",
  "--oct-warn-fg: #8a5200",
  "--oct-warn-soft: #fbf0dc",
  "--oct-danger: #b3261e",
  "--oct-danger-fg: #b3261e",
  "--oct-danger-soft: #fbe6e4",
  ...chartSeries("light"),
];
const THEME_DARK = [
  "--oct-bg: #131315",
  "--oct-surface: #1c1c1f",
  "--oct-surface-warm: #211f1c",
  "--oct-fg: #ececef",
  "--oct-fg-2: #d0d0d5",
  "--oct-fg-soft: #b0b0b8",
  "--oct-muted: #9a9aa3",
  "--oct-meta: #9a9aa3",
  "--oct-border: #3a3a40",
  "--oct-border-soft: #2a2a2f",
  "--oct-selection: #25365e",
  "--oct-accent: #7ea2f5",
  "--oct-accent-fg: #7ea2f5",
  "--oct-accent-on: #101018",
  "--oct-accent-soft: #1f2a46",
  "--oct-success: #5fc592",
  "--oct-success-fg: #5fc592",
  "--oct-success-soft: #173024",
  "--oct-warn: #e0a23c",
  "--oct-warn-fg: #e0a23c",
  "--oct-warn-soft: #33270f",
  "--oct-danger: #f08a82",
  "--oct-danger-fg: #f08a82",
  "--oct-danger-soft: #3a1b19",
  ...chartSeries("dark"),
];

function themeStyles(): string {
  const rule = (tokens: ReadonlyArray<string>) => tokens.map((token) => `${token};`).join(" ");
  return [
    `<style>:root { color-scheme: light dark; ${rule(THEME_SHARED)} ${rule(THEME_LIGHT)} }`,
    `@media (prefers-color-scheme: dark) { :root { ${rule(THEME_DARK)} } }`,
    "html { background: var(--oct-bg); }</style>",
    `<style>${DESIGN_FRAME_KIT}</style>`,
  ].join("");
}

export interface RenderDesignFramePageOptions {
  /**
   * Frame to display initially (`data-start`) and use for the viewport meta
   * tag. A document design named a frame shows that frame alone.
   */
  readonly frameId?: string;
  /** The share's look. A design that follows the workspace theme draws in it, as in the app. */
  readonly look?: Readonly<Record<string, string>>;
  /** Where a bundled face's file is served, for the faces a brand names. */
  readonly faceAddress?: (file: string) => string;
  /**
   * A deck slide's builds and the step to draw them at: the build rules go
   * after the author's stylesheet and the step on the page's root, as the
   * app writes them into a slide, so the page still runs nothing.
   */
  readonly builds?: { readonly styles: string; readonly step: number };
  /**
   * A running page's kit libraries, each one classic script as the app's
   * host writes it, ahead of the author's markup. Never on a static page.
   */
  readonly kitScripts?: ReadonlyArray<string>;
  /** The style elements' text of those libraries with stylesheets, before the page's own styles. */
  readonly kitStyles?: ReadonlyArray<string>;
  /**
   * The page runs: a frame written in JSX is drawn from the plain script the
   * host made of it (share version 36), never from its JSX.
   */
  readonly running?: true;
}

/**
 * The brand a design's frames are drawn in: the share's look when the design
 * follows the workspace theme, else its own brand when it is a brand design,
 * running or not (share version 24). A running frame's policy loads no font,
 * so its brand's faces fall back to their generic families. Undefined draws
 * it as before looks.
 */
export function designFrameBrand(
  block: DesignBlock,
  look: Readonly<Record<string, string>> | undefined,
): Readonly<Record<string, string>> | undefined {
  const themed =
    (block.theme ?? (block.size === "document" ? "workspace" : "none")) === "workspace";
  if (themed) return look;
  return block.theme === "brand" ? block.brand : undefined;
}

/**
 * The page for one design's frames, as the app draws them but without the
 * host bridge: a shared page has no host to report to. A static design gets a
 * page per request that runs nothing; the response policy, not the markup,
 * is what keeps it that way.
 */
export function renderDesignFramePage(
  block: DesignBlock,
  images: ReadonlyArray<CanvasShareImage>,
  imageAddress: (image: CanvasShareImage) => string,
  options?: RenderDesignFramePageOptions,
): string {
  // An image the share carries is drawn from its own address on this
  // origin, which the browser fetches once however often the frame names it;
  // a declared image the share does not carry keeps its reference, which
  // loads nothing.
  const carried = new Map(images.map((image) => [String(image.imageRef), image]));
  const imageOf = new Map(
    (block.assets ?? []).map((asset) => [String(asset.assetId), String(asset.imageRef)]),
  );
  const draw = (markup: string, language: "html" | "css") =>
    withDrawnDesignAssetAddresses(markup, language, (assetId) => {
      const image = carried.get(imageOf.get(assetId) ?? "");
      return image === undefined ? `octant-asset:${assetId}` : imageAddress(image);
    });
  const isDocument = block.size === "document";
  const themed = (block.theme ?? (isDocument ? "workspace" : "none")) === "workspace";
  const brand = designFrameBrand(block, options?.look);
  const faceAddress = options?.faceAddress;
  const faces =
    brand === undefined || faceAddress === undefined ? "" : canvasLookFaceRules(brand, faceAddress);
  const activeFrame =
    options?.frameId === undefined
      ? block.frames[0]
      : (block.frames.find((frame) => String(frame.frameId) === options.frameId) ??
        block.frames[0]);
  const viewport =
    block.size === "document"
      ? undefined
      : (activeFrame?.customSize ?? CANVAS_DESIGN_VIEWPORT[block.size]);
  const startId = String(activeFrame?.frameId ?? "");
  const styles = draw(block.styles ?? "", "css");
  // Keep every frame in the document even when `?f=` selects a non-first
  // starting frame so authored `#otherFrame` fragment links keep working under
  // static `sandbox=""` CSP while `data-start` shows the requested frame first.
  const frames = block.frames
    .map((frame) => {
      const id = String(frame.frameId);
      const markup = options?.running === true ? (frame.runningHtml ?? frame.html) : frame.html;
      return `<div class="octant-frame" id="${escapeHtml(id)}"${id === startId ? " data-start" : ""}>${draw(markup, "html")}</div>`;
    })
    .join("");
  const builds = options?.builds;
  return [
    "<!doctype html>",
    builds === undefined
      ? '<html><head><meta charset="utf-8">'
      : `<html data-octant-step="${String(builds.step)}"><head><meta charset="utf-8">`,
    `<meta name="viewport" content="width=${viewport === undefined ? "device-width" : String(viewport.width)}">`,
    '<meta name="robots" content="noindex, nofollow">',
    // The kit checked each library's text could not end its element.
    ...(options?.kitScripts ?? []).map((script) => `<script>${script}</script>`),
    ...(options?.kitStyles ?? []).map((style) => `<style>${style}</style>`),
    `<title>${escapeHtml(block.title)}</title>`,
    `<style>${
      isDocument
        ? options?.frameId === undefined
          ? DOCUMENT_FRAME_RULES
          : `${DOCUMENT_FRAME_RULES}\n${SOLE_DOCUMENT_FRAME_RULE}`
        : DEVICE_FRAME_RULES
    }</style>`,
    faces === "" ? "" : `<style>${faces}</style>`,
    brand !== undefined
      ? designBrandStyleTags(brand)
      : themed
        ? themeStyles()
        : `<style>${UNTHEMED_PAGE}</style>`,
    // A stylesheet that closes its element would let author text become markup.
    `<style>${styles.replace(/<\/style/gi, "<\\/style")}</style>`,
    builds === undefined ? "" : `<style>${builds.styles}</style>`,
    `</head><body>${frames}</body></html>`,
  ].join("");
}

function plain(status: number, text: string, policy: string): Response {
  return new Response(text, {
    status,
    headers: {
      ...FRAME_HEADERS,
      "content-type": "text/plain; charset=utf-8",
      "content-security-policy": policy,
    },
  });
}

/** One image a design's frame shows, answered without reading the share's other images. */
function frameImage(
  request: Request,
  ctx: ServiceContext,
  id: string,
  blockId: string,
  sha256: string,
  token: string,
): Response {
  const refused = staticFramePolicy(ctx.publicOrigin);
  const key = ctx.store.frameKey();
  const now = ctx.store.now();
  const answer = ctx.store.withImages(id, (share) => {
    if (!frameImageTokenIsValid(key, id, share.revision, blockId, now, token)) {
      return plain(403, "This image address is not valid or has expired.", refused);
    }
    // Only the images this design names, by the share's own references.
    const image = share.images.find((each) => each.sha256 === sha256 && each.designs.has(blockId));
    if (image === undefined) return undefined;
    return carriedImageResponse(request, image, {
      ...FRAME_HEADERS,
      "content-security-policy": refused,
      // A sandboxed frame's origin is opaque, so its own images are a
      // cross-origin load; the token in the address is the authority.
      "access-control-allow-origin": "*",
      "cross-origin-resource-policy": "cross-origin",
    });
  });
  return answer ?? plain(404, "Not found", refused);
}

/**
 * The user-content origin: `GET /f/<id>/<blockId>?t=<frame token>`, a
 * design's frame page, and `GET /f/<id>/<blockId>/images/<sha256>?t=<image
 * token>`, one image that design shows, and `GET /f/fonts/<file>`, a bundled
 * face, and nothing else. The frame page hands its images a token of their
 * own, for the same link, revision and block, so an image is served only to a
 * frame the viewer opened.
 */
export function handleFrame(
  request: Request,
  ctx: ServiceContext,
  client: string,
): Response | Promise<Response> {
  const refused = staticFramePolicy(ctx.publicOrigin);
  const url = new URL(request.url);
  if (url.pathname.startsWith(FRAME_FACE_PREFIX)) return frameFace(request, ctx);
  const match = /^\/f\/([^/]+)\/([^/]+)(?:\/images\/([0-9a-f]{64}))?$/.exec(url.pathname);
  if (request.method !== "GET" || match === null) return plain(404, "Not found", refused);
  const id = match[1] ?? "";
  const sha256 = match[3];
  let blockId: string;
  try {
    blockId = decodeURIComponent(match[2] ?? "");
  } catch {
    return plain(404, "Not found", refused);
  }
  const token = url.searchParams.get("t") ?? "";
  if (sha256 !== undefined) {
    return ctx.limiter.allow("image", client)
      ? frameImage(request, ctx, id, blockId, sha256, token)
      : plain(429, "Too many requests", refused);
  }
  if (!ctx.limiter.allow("view", client)) {
    return plain(429, "Too many requests", refused);
  }
  const now = ctx.store.now();
  if (!isFrameTokenStructurallyLive(now, token)) {
    return plain(403, "This frame address is not valid or has expired.", refused);
  }
  const lookup = ctx.store.lookup(id);
  if (lookup.status !== "active") return plain(404, "Not found", refused);
  const { share } = lookup;
  const key = ctx.store.frameKey();
  const mode: FrameMode | undefined = readFrameToken(key, id, share.revision, blockId, now, token);
  if (mode === undefined)
    return plain(403, "This frame address is not valid or has expired.", refused);
  const block = share.document.blocks.find(
    (candidate) => candidate.kind === "design" && String(candidate.blockId) === blockId,
  );
  // Only the images this design names, by the share's own references.
  const named = new Set(
    block?.kind === "design" ? (block.assets ?? []).map((asset) => String(asset.imageRef)) : [],
  );
  const images = (share.document.images ?? []).filter((image) => named.has(String(image.imageRef)));
  if (block?.kind !== "design") return plain(404, "Not found", refused);
  // A token minted for a static frame never opens the script policy, and a
  // running token only opens a design that declared it runs script.
  if (mode === "running" && block.runsScript !== true) return plain(404, "Not found", refused);
  // Nor one this service cannot run as Octant would: a kit library it cannot
  // write as pinned, a script written as JSX that came without its plain
  // script, or the Canvas's tables and sheets, whose values only the host
  // writes into a page.
  if (mode === "running" && shareRunBlocker(block) !== undefined) {
    return plain(404, "Not found", refused);
  }
  // The kit's libraries, written into the page as the app's host writes them.
  const kit = mode === "running" ? loadShareKit(block.libraries) : undefined;
  if (kit?.status === "refused") return plain(404, "Not found", refused);
  const requestedFrameId = url.searchParams.get("f") ?? undefined;
  if (
    requestedFrameId !== undefined &&
    !block.frames.some((candidate) => String(candidate.frameId) === requestedFrameId)
  ) {
    return plain(404, "Not found", refused);
  }
  const builds = mode === "static" ? slideBuilds(share.document.blocks, blockId, url) : undefined;
  const base = `/f/${id}/${encodeURIComponent(blockId)}/images/`;
  const imageToken = encodeURIComponent(mintFrameImageToken(key, id, share.revision, blockId, now));
  const imagePrefix = images.length === 0 ? "" : `${new URL(ctx.usercontentOrigin).origin}${base}`;
  const address = (image: CanvasShareImage) => `${base}${image.sha256}?t=${imageToken}`;
  const look = share.document.look;
  // A static frame loads the bundled faces its brand names from this origin.
  // A running frame's policy loads no font, so it draws the look's colours in
  // the look's generic families.
  const facePrefix =
    mode === "running" || designFrameBrand(block, look) === undefined
      ? ""
      : `${new URL(ctx.usercontentOrigin).origin}${FRAME_FACE_PREFIX}`;
  return new Response(
    renderDesignFramePage(block, images, address, {
      ...(requestedFrameId === undefined ? {} : { frameId: requestedFrameId }),
      ...(look === undefined ? {} : { look }),
      ...(facePrefix === "" ? {} : { faceAddress: (file: string) => `${facePrefix}${file}` }),
      ...(builds === undefined ? {} : { builds }),
      ...(kit === undefined || kit.scripts.length === 0 ? {} : { kitScripts: kit.scripts }),
      ...(kit === undefined || kit.styles.length === 0 ? {} : { kitStyles: kit.styles }),
      ...(mode === "running" ? { running: true as const } : {}),
    }),
    {
      status: 200,
      headers: {
        ...FRAME_HEADERS,
        "content-type": "text/html; charset=utf-8",
        "content-security-policy":
          mode === "running"
            ? runningFramePolicy(ctx.publicOrigin, imagePrefix)
            : staticFramePolicy(ctx.publicOrigin, imagePrefix, facePrefix),
      },
    },
  );
}

/**
 * The builds a static frame is drawn at, from its address: the deck slide
 * that shows this design (`slide`) and how many of its builds are shown
 * (`step`). Neither is signed, and neither needs to be: they only choose
 * among the builds the share carries for a frame the token already opens.
 * Anything else draws the frame finished.
 */
function slideBuilds(
  blocks: ReadonlyArray<CanvasStaticExportBlock>,
  blockId: string,
  url: URL,
): { readonly styles: string; readonly step: number } | undefined {
  const slideId = url.searchParams.get("slide");
  const stepText = url.searchParams.get("step");
  if (slideId === null || stepText === null || !/^\d{1,2}$/.test(stepText)) return undefined;
  const step = Number(stepText);
  for (const block of blocks) {
    if (block.kind !== "deck") continue;
    const slide = block.slides.find(
      (candidate) => String(candidate.slideId) === slideId && String(candidate.blockId) === blockId,
    );
    const builds = slide?.builds ?? [];
    if (builds.length === 0 || step > Math.min(builds.length, CANVAS_MAX_DECK_BUILDS)) continue;
    return { styles: canvasDeckBuildStyles(builds), step };
  }
  return undefined;
}

/**
 * A bundled face for a frame: `GET /f/fonts/<file>`, one of the files the
 * faces a look may name, and nothing else. A frame's origin is opaque, so
 * its fonts are a cross-origin load; the face is public, as the app's is.
 */
async function frameFace(request: Request, ctx: ServiceContext): Promise<Response> {
  const refused = staticFramePolicy(ctx.publicOrigin);
  const url = new URL(request.url);
  if (request.method !== "GET") return plain(404, "Not found", refused);
  const face = await faceResponse(url.pathname.slice(FRAME_FACE_PREFIX.length), {
    ...FRAME_HEADERS,
    "content-security-policy": refused,
    "access-control-allow-origin": "*",
    "cross-origin-resource-policy": "cross-origin",
  });
  return face ?? plain(404, "Not found", refused);
}
