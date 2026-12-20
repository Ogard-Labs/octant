import { installCanvasLookFontsFrom } from "../canvasLookFonts";
import { installCanvasLookDeclaredFacesFrom } from "../useCanvasLookFaces";

/**
 * The audience's window for Present's presenter view: a blank page of this
 * app's own, which the player draws the current slide into while the
 * presenter keeps the notes, the next slide, and the clock. It loads nothing:
 * it is `about:blank`, given this page's stylesheets and theme, kept in step
 * while it is open (a stylesheet loaded later, a theme or Reduce motion
 * changed in the app), and the desktop app opens no other window from a page
 * and places this one on the display the app is not on.
 */
export const PRESENT_AUDIENCE_WINDOW = "octant-present-audience";

export interface PresentAudience {
  /** Where the audience's slide is drawn. */
  readonly root: HTMLElement;
  /** The window's inner size, and a way to hear it change. */
  readonly size: () => { readonly width: number; readonly height: number };
  readonly onResize: (listener: () => void) => () => void;
  /** Hears keys pressed in the audience window, and its closing; returns a stop. */
  readonly listen: (onKey: (event: KeyboardEvent) => void, onClosed: () => void) => () => void;
  readonly close: () => void;
}

export function openPresentAudience(title: string): PresentAudience | undefined {
  if (typeof window === "undefined" || typeof window.open !== "function") return undefined;
  let popup: Window | null = null;
  try {
    popup = window.open("", PRESENT_AUDIENCE_WINDOW, "popup=yes,width=1280,height=720");
  } catch {
    return undefined;
  }
  if (popup === null) return undefined;
  const audience = popup;
  const page = audience.document;
  const mirror = mirrorPresentStyles(document, page, `${title} — Present`);
  audience.addEventListener("pagehide", mirror.stop);
  page.body.replaceChildren();
  page.body.className = "canvas-deck-audience-page";
  const root = page.createElement("div");
  root.className = "canvas-deck-audience-root";
  page.body.append(root);
  return {
    root,
    size: () => ({ width: audience.innerWidth, height: audience.innerHeight }),
    onResize: (listener) => {
      audience.addEventListener("resize", listener);
      return () => audience.removeEventListener("resize", listener);
    },
    listen: (onKey, onClosed) => {
      page.addEventListener("keydown", onKey, true);
      audience.addEventListener("pagehide", onClosed);
      // A window closed from its own frame may not say so to its opener.
      const timer = window.setInterval(() => {
        if (audience.closed) onClosed();
      }, 500);
      return () => {
        page.removeEventListener("keydown", onKey, true);
        audience.removeEventListener("pagehide", onClosed);
        window.clearInterval(timer);
      };
    },
    close: () => {
      mirror.stop();
      if (!audience.closed) audience.close();
    },
  };
}

/**
 * Gives `page` the stylesheets, root attributes (theme, scheme, Reduce
 * motion), and look faces of `source`, and again whenever they change, until
 * stopped, so a slide draws there as it does here. A look's faces are added
 * to a window by script rather than by a stylesheet, so they are given
 * apart, and again each time the app's window finishes loading a face. The
 * title is the page's own.
 */
export function mirrorPresentStyles(
  source: Document,
  page: Document,
  title: string,
): { readonly stop: () => void } {
  const copyStyles = () => {
    page.head.replaceChildren(
      ...Array.from(source.querySelectorAll('link[rel="stylesheet"], style'), (node) =>
        page.importNode(node, true),
      ),
    );
    page.title = title;
  };
  const copyRoot = () => {
    const from = source.documentElement;
    const to = page.documentElement;
    for (const attribute of Array.from(to.attributes)) {
      if (!from.hasAttribute(attribute.name)) to.removeAttribute(attribute.name);
    }
    for (const attribute of Array.from(from.attributes)) {
      if (to.getAttribute(attribute.name) !== attribute.value) {
        to.setAttribute(attribute.name, attribute.value);
      }
    }
  };
  const copyFonts = () => {
    installCanvasLookFontsFrom(source, page);
    installCanvasLookDeclaredFacesFrom(source, page);
  };
  copyStyles();
  copyRoot();
  copyFonts();
  const fonts: Partial<FontFaceSet> | undefined = source.fonts;
  fonts?.addEventListener?.("loadingdone", copyFonts);
  const stopFonts = () => fonts?.removeEventListener?.("loadingdone", copyFonts);
  if (typeof MutationObserver === "undefined") return { stop: stopFonts };
  const observer = new MutationObserver((records) => {
    if (records.some((record) => record.target === source.documentElement)) copyRoot();
    if (records.some((record) => record.target !== source.documentElement)) copyStyles();
  });
  observer.observe(source.documentElement, { attributes: true });
  observer.observe(source.head, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  });
  return {
    stop: () => {
      observer.disconnect();
      stopFonts();
    },
  };
}
