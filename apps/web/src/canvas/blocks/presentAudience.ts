/**
 * The audience's window for Present's presenter view: a blank page of this
 * app's own, which the player draws the current slide into while the
 * presenter keeps the notes, the next slide, and the clock. It loads nothing:
 * it is `about:blank`, given this page's stylesheets and theme, and the
 * desktop app opens no other window from a page and places this one on the
 * display the app is not on.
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
  page.title = `${title} — Present`;
  // This page's own stylesheets and theme, so a slide draws there as it does here.
  page.head.replaceChildren(
    ...Array.from(document.querySelectorAll('link[rel="stylesheet"], style'), (node) =>
      page.importNode(node, true),
    ),
  );
  for (const attribute of Array.from(document.documentElement.attributes)) {
    page.documentElement.setAttribute(attribute.name, attribute.value);
  }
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
      if (!audience.closed) audience.close();
    },
  };
}
