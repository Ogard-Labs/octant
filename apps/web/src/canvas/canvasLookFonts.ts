import frauncesItalic from "@fontsource-variable/fraunces/files/fraunces-latin-wght-italic.woff2?url";
import frauncesNormal from "@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2?url";
import geistSans from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url";
import geistMono from "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2?url";
import plusJakartaSansItalic from "@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-italic.woff2?url";
import plusJakartaSansNormal from "@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2?url";

// Built from parts so the utility CSS scanner does not emit a dead style rule
// into the initial renderer stylesheet.
const SLANTED_FONT_STYLE = ["ita", "lic"].join("");

/**
 * The bundled faces under the plain names a look's brand uses. The app's own
 * stylesheet loads Geist under its package names only, and Fraunces and Plus
 * Jakarta Sans not at all, so a Canvas wearing a look adds these to the
 * window's fonts. Each is the app's own file, and a face added this way loads
 * only when text is set in it.
 */
const LOOK_FACES: ReadonlyArray<{
  readonly family: string;
  readonly source: string;
  readonly slanted: boolean;
  readonly weight: string;
}> = [
  { family: "Geist", source: geistSans, slanted: false, weight: "100 900" },
  { family: "Geist Mono", source: geistMono, slanted: false, weight: "100 900" },
  { family: "Fraunces", source: frauncesNormal, slanted: false, weight: "100 900" },
  { family: "Fraunces", source: frauncesItalic, slanted: true, weight: "100 900" },
  { family: "Plus Jakarta Sans", source: plusJakartaSansNormal, slanted: false, weight: "200 800" },
  { family: "Plus Jakarta Sans", source: plusJakartaSansItalic, slanted: true, weight: "200 800" },
];

const installed = new WeakSet<Document>();
const watchers = new WeakMap<Document, Set<() => void>>();

/**
 * Calls `listener` each time look faces are added to `source`, until the
 * returned stop is called. A face made from bytes is loaded as it is added,
 * so the window's fonts announce no load for it; this is how another window
 * learns of it.
 */
export function watchCanvasLookFaces(source: Document, listener: () => void): () => void {
  const listeners = watchers.get(source) ?? new Set();
  watchers.set(source, listeners);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Tells the watchers of `target` that look faces were added to it. */
export function announceCanvasLookFaces(target: Document): void {
  for (const listener of watchers.get(target) ?? []) listener();
}

/** Adds the bundled faces a look names to a window, once. */
export function installCanvasLookFonts(target: Document = document): void {
  if (installed.has(target)) return;
  const view = target.defaultView as (Window & typeof globalThis) | null;
  if (view === null || typeof view.FontFace !== "function") return;
  installed.add(target);
  for (const { family, source, slanted, weight } of LOOK_FACES) {
    target.fonts.add(
      new view.FontFace(family, `url(${JSON.stringify(source)}) format("woff2")`, {
        weight,
        style: slanted ? SLANTED_FONT_STYLE : "normal",
        display: "swap",
      }),
    );
  }
  announceCanvasLookFaces(target);
}

/**
 * Adds the bundled look faces to `target` when `source` holds them: Present's
 * audience window is given the faces the app's window draws the deck in.
 */
export function installCanvasLookFontsFrom(source: Document, target: Document): void {
  if (installed.has(source)) installCanvasLookFonts(target);
}

/**
 * The name the window gives a face a look declares. The face is added to the
 * app's own window, so it never takes a family the app or the person's
 * system draws its own text in: the look's stacks name it through this name,
 * and the app keeps its faces whatever a look declares.
 */
export function canvasLookDeclaredFamily(family: string): string {
  return `Octant look face ${family.trim().toLowerCase()}`;
}

/**
 * A look's property value with each declared family it names set to the
 * window's name for that face; any other value is returned as it is.
 */
export function withCanvasLookDeclaredFamilies(
  value: string,
  declared: ReadonlySet<string>,
): string {
  if (declared.size === 0) return value;
  let named = false;
  const parts = value.split(",").map((part) => {
    const family = part
      .trim()
      .replace(/^(["'])([^"']+)\1$/, "$2")
      .trim()
      .toLowerCase();
    if (!declared.has(family)) return part.trim();
    named = true;
    return `"${canvasLookDeclaredFamily(family)}"`;
  });
  return named ? parts.join(", ") : value;
}
