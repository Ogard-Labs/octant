/**
 * The in-page half of a deck's pictures and PDF. The preview page draws the
 * deck's slides one after another at 1920 by 1080 (`DeckPrintSlides` in the
 * web app); these run inside that page. Each is self-contained: the browser
 * receives its source, so it can name nothing outside itself.
 */

/** Each slide the preview page draws for a deck; the web app's `DECK_PRINT_SLIDE_SELECTOR`. */
export const CANVAS_DECK_PRINT_SLIDE_SELECTOR = ".canvas-deck-print__slide";

/**
 * Whether every slide's frames have loaded, fonts included. A slide drawn for
 * print is same-origin, so its page can be read; a frame that cannot be read
 * is left to the page's own settle.
 */
export function deckPrintFramesSettled(selector: string): boolean {
  for (const frame of Array.from(document.querySelectorAll(`${selector} iframe`))) {
    let inner: Document | null = null;
    try {
      inner = (frame as HTMLIFrameElement).contentDocument;
    } catch {
      continue;
    }
    if (inner === null) continue;
    if (inner.readyState !== "complete" || inner.fonts.status !== "loaded") return false;
  }
  return true;
}

/**
 * For each slide, whether a PDF may hold it as the page draws it, its text
 * selectable, rather than as its picture.
 *
 * Measured in the host's browser: print drops the page ground of a frame
 * that is not same-origin even with exact colour, drops gradients and colours
 * without exact colour, draws a large box shadow as a solid block, and drops
 * a backdrop blur. A filter blur, gradients, and the ground survive in a
 * same-origin frame printed with exact colour. So a slide prints as drawn
 * only when it and every frame in it print with exact colour, every frame is
 * same-origin and runs no script, and nothing in it casts a shadow, blurs
 * what is behind it, or is too large to read through.
 */
export function readSlidesPrintAsDrawn(selector: string): ReadonlyArray<boolean> {
  const MAX_ELEMENTS = 20_000;
  const drawn = (value: string): boolean => value !== "" && value !== "none";
  const unprintable = (style: CSSStyleDeclaration): boolean =>
    drawn(style.boxShadow) ||
    drawn(style.textShadow) ||
    style.filter.includes("drop-shadow") ||
    drawn(style.getPropertyValue("backdrop-filter")) ||
    drawn(style.getPropertyValue("-webkit-backdrop-filter"));
  const exact = (style: CSSStyleDeclaration): boolean =>
    style.getPropertyValue("print-color-adjust") === "exact" ||
    style.getPropertyValue("-webkit-print-color-adjust") === "exact";
  const printsAsDrawn = (root: Element, budget: { left: number }): boolean => {
    const view = root.ownerDocument.defaultView;
    if (view === null || !exact(view.getComputedStyle(root))) return false;
    for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
      budget.left -= 1;
      if (budget.left < 0) return false;
      if (
        unprintable(view.getComputedStyle(element)) ||
        unprintable(view.getComputedStyle(element, "::before")) ||
        unprintable(view.getComputedStyle(element, "::after"))
      ) {
        return false;
      }
      if (element.tagName !== "IFRAME") continue;
      const sandbox = (element.getAttribute("sandbox") ?? "allow-scripts").split(/\s+/);
      if (sandbox.includes("allow-scripts") || !sandbox.includes("allow-same-origin")) return false;
      let inner: Document | null = null;
      try {
        inner = (element as HTMLIFrameElement).contentDocument;
      } catch {
        return false;
      }
      if (inner === null || inner.documentElement === null) return false;
      if (!printsAsDrawn(inner.documentElement, budget)) return false;
    }
    return true;
  };
  return Array.from(document.querySelectorAll(selector)).map((slide) =>
    printsAsDrawn(slide, { left: MAX_ELEMENTS }),
  );
}

/**
 * Puts a picture in place of each slide that does not print as drawn, then
 * adds a page of its own size for each design the deck does not place, as
 * its picture, and waits for every picture to decode. `null` keeps a slide as
 * the page drew it.
 */
export async function placeDeckPrintPictures(input: {
  readonly selector: string;
  readonly slides: ReadonlyArray<string | null>;
  readonly sheets: ReadonlyArray<{
    readonly src: string;
    readonly width: number;
    readonly height: number;
  }>;
}): Promise<void> {
  const picture = (src: string): HTMLImageElement => {
    const image = document.createElement("img");
    image.alt = "";
    image.className = "canvas-deck-print__picture";
    image.src = src;
    return image;
  };
  const slides = Array.from(document.querySelectorAll(input.selector));
  slides.forEach((slide, index) => {
    const src = input.slides[index];
    if (typeof src === "string") slide.replaceChildren(picture(src));
  });
  const container = slides.at(-1)?.parentElement;
  if (container !== null && container !== undefined && input.sheets.length > 0) {
    const sizes = new Set<string>();
    for (const sheet of input.sheets) {
      const size = `${String(sheet.width)}x${String(sheet.height)}`;
      sizes.add(size);
      const section = document.createElement("section");
      section.className = "canvas-deck-print__sheet";
      section.style.width = `${String(sheet.width)}px`;
      section.style.height = `${String(sheet.height)}px`;
      section.style.setProperty("page", `octant-sheet-${size}`);
      section.append(picture(sheet.src));
      container.append(section);
    }
    const style = document.createElement("style");
    style.textContent = [...sizes]
      .map((size) => {
        const [width, height] = size.split("x");
        return `@page octant-sheet-${size} { size: ${width ?? "0"}px ${height ?? "0"}px; margin: 0; }`;
      })
      .join("\n");
    document.head.append(style);
  }
  await Promise.all(
    Array.from(document.images).map((image) => image.decode().catch(() => undefined)),
  );
}
