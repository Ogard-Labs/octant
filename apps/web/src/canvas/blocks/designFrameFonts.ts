import type { CanvasDesignFontFaceResolution } from "@octant/contracts/canvas";
import frauncesItalic from "@fontsource-variable/fraunces/files/fraunces-latin-wght-italic.woff2?url&inline";
import frauncesNormal from "@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2?url&inline";
import geistSans from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url&inline";
import geistMono from "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2?url&inline";
import plusJakartaSansItalic from "@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-italic.woff2?url&inline";
import plusJakartaSansNormal from "@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2?url&inline";

interface BundledFaceSpec {
  readonly family: string;
  readonly source: string;
  readonly slanted: boolean;
  readonly weight: string;
}

// Built dynamically so the utility CSS scanner does not emit a dead style rule
// into the initial renderer stylesheet.
const SLANTED_FONT_STYLE = ["ita", "lic"].join("");

/**
 * Octant's bundled faces, handed to a same-origin static design frame by the
 * host alongside any resolved Project or cached Google `.woff2` faces.
 *
 * A `srcdoc` frame inherits the app's content policy, whose `font-src 'self'`
 * refuses the `data:` font a page could name itself, and the frame's own
 * policy refuses everything else. Chromium logs exactly that refusal for an
 * `@font-face` with a `data:` source. A font built from bytes is not a load,
 * so the host builds each face from bytes in the frame's own realm and adds it
 * to the frame's fonts. That needs a same-origin frame; with no script
 * permitted, the page itself still runs nothing.
 */
const FACES: ReadonlyArray<BundledFaceSpec> = [
  { family: "Geist Variable", source: geistSans, slanted: false, weight: "100 900" },
  { family: "Geist Mono Variable", source: geistMono, slanted: false, weight: "100 900" },
  // The plain names a look's brand uses for the Geist faces.
  { family: "Geist", source: geistSans, slanted: false, weight: "100 900" },
  { family: "Geist Mono", source: geistMono, slanted: false, weight: "100 900" },
  { family: "Fraunces", source: frauncesNormal, slanted: false, weight: "100 900" },
  { family: "Fraunces", source: frauncesItalic, slanted: true, weight: "100 900" },
  { family: "Fraunces Variable", source: frauncesNormal, slanted: false, weight: "100 900" },
  { family: "Fraunces Variable", source: frauncesItalic, slanted: true, weight: "100 900" },
  {
    family: "Plus Jakarta Sans",
    source: plusJakartaSansNormal,
    slanted: false,
    weight: "200 800",
  },
  {
    family: "Plus Jakarta Sans",
    source: plusJakartaSansItalic,
    slanted: true,
    weight: "200 800",
  },
  {
    family: "Plus Jakarta Sans Variable",
    source: plusJakartaSansNormal,
    slanted: false,
    weight: "200 800",
  },
  {
    family: "Plus Jakarta Sans Variable",
    source: plusJakartaSansItalic,
    slanted: true,
    weight: "200 800",
  },
];

let decoded:
  | ReadonlyArray<{
      readonly family: string;
      readonly style: string;
      readonly weight: string;
      readonly bytes: Uint8Array<ArrayBuffer>;
    }>
  | undefined;

function decodeBase64Bytes(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

function faceBytes(): ReadonlyArray<{
  readonly family: string;
  readonly style: string;
  readonly weight: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}> {
  decoded ??= FACES.map(({ family, source, slanted, weight }) => {
    const base64 = source.slice(source.indexOf(",") + 1);
    return {
      family,
      style: slanted ? SLANTED_FONT_STYLE : "normal",
      weight,
      bytes: decodeBase64Bytes(base64),
    };
  });
  return decoded;
}

const installedFaceKeys = new WeakMap<Document, Set<string>>();

function fontInstallKey(
  family: string,
  weight: string,
  style: string,
  fingerprint: string,
): string {
  return `${family.toLowerCase()}|${weight}|${style}|${fingerprint}`;
}

/**
 * Adds Octant's bundled offline faces and any host-resolved `.woff2` faces to
 * a same-origin static design frame, skipping faces already installed on that
 * document. Returns `true` once any newly added faces finish loading so callers
 * can re-measure text layout overlays.
 */
export function installFrameFonts(
  frame: HTMLIFrameElement,
  extraFonts?: ReadonlyArray<CanvasDesignFontFaceResolution>,
): Promise<boolean> {
  const view = frame.contentWindow as (Window & typeof globalThis) | null;
  const page = frame.contentDocument;
  if (view === null || page === null || typeof view.FontFace !== "function") {
    return Promise.resolve(false);
  }
  let seen = installedFaceKeys.get(page);
  if (seen === undefined) {
    seen = new Set<string>();
    installedFaceKeys.set(page, seen);
  }
  const loads: Array<Promise<unknown>> = [];
  for (const { family, style, weight, bytes } of faceBytes()) {
    const key = fontInstallKey(family, weight, style, "bundled");
    if (seen.has(key)) continue;
    seen.add(key);
    const face = new view.FontFace(family, bytes, { weight, style, display: "swap" });
    page.fonts.add(face);
    loads.push(face.load().catch(() => undefined));
  }
  if (extraFonts !== undefined && extraFonts.length > 0) {
    for (const resolved of extraFonts) {
      if (resolved.status !== "resolved") continue;
      const fingerprint = `${String(resolved.data.length)}:${resolved.data.slice(0, 24)}:${resolved.data.slice(-16)}`;
      const key = fontInstallKey(resolved.family, resolved.weight, resolved.style, fingerprint);
      if (seen.has(key)) continue;
      try {
        const bytes = decodeBase64Bytes(resolved.data);
        const face = new view.FontFace(resolved.family, bytes, {
          weight: resolved.weight,
          style: resolved.style,
          display: "swap",
        });
        seen.add(key);
        page.fonts.add(face);
        loads.push(face.load().catch(() => undefined));
      } catch {
        // Ignore malformed base64 rather than breaking the frame render.
      }
    }
  }
  if (loads.length === 0) return Promise.resolve(false);
  return Promise.allSettled(loads).then(() => true);
}
