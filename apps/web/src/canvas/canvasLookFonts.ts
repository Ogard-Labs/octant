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
}
