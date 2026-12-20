import { afterEach, describe, expect, it } from "vitest";
import { installCanvasLookFonts } from "../canvasLookFonts";
import { installCanvasLookDeclaredFaces } from "../useCanvasLookFaces";
import { mirrorPresentStyles } from "./presentAudience";

/** A frame's own document, whose window records the faces added to it. */
function fontFrame() {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const page = frame.contentDocument;
  const view = frame.contentWindow;
  if (page === null || view === null) throw new Error("expected the frame's window");
  const families: string[] = [];
  class RecordedFontFace {
    readonly family: string;
    constructor(family: string) {
      this.family = family;
    }
  }
  const fonts = Object.assign(new EventTarget(), {
    add: (face: RecordedFontFace) => {
      families.push(face.family);
    },
  });
  Object.defineProperty(view, "FontFace", { configurable: true, value: RecordedFontFace });
  Object.defineProperty(page, "fonts", { configurable: true, value: fonts });
  return { frame, page, families, fonts };
}

/** A turn of the event loop, after which a mutation observer has run. */
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("the audience's window", () => {
  const added: Element[] = [];
  afterEach(() => {
    for (const element of added.splice(0)) element.remove();
    document.documentElement.removeAttribute("data-octant-reduced-motion");
  });

  it("keeps the app's stylesheets and root attributes in step until Present closes", async () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    added.push(frame);
    const page = frame.contentDocument;
    if (page === null) throw new Error("expected the frame's page");
    const first = document.createElement("style");
    first.textContent = ".first { color: red; }";
    document.head.append(first);
    added.push(first);

    const mirror = mirrorPresentStyles(document, page, "Launch — Present");
    expect(page.title).toBe("Launch — Present");
    expect(page.head.textContent).toContain(".first { color: red; }");

    // A stylesheet the app loads later, and Reduce motion turned on in the app.
    const later = document.createElement("style");
    later.textContent = ".later { color: blue; }";
    document.head.append(later);
    added.push(later);
    document.documentElement.setAttribute("data-octant-reduced-motion", "true");
    await settled();
    expect(page.head.textContent).toContain(".later { color: blue; }");
    expect(page.title).toBe("Launch — Present");
    expect(page.documentElement.getAttribute("data-octant-reduced-motion")).toBe("true");

    // Turned off again, the attribute leaves the audience's root too.
    document.documentElement.removeAttribute("data-octant-reduced-motion");
    await settled();
    expect(page.documentElement.hasAttribute("data-octant-reduced-motion")).toBe(false);

    // Once Present closes, nothing more is copied.
    mirror.stop();
    document.documentElement.setAttribute("data-octant-reduced-motion", "true");
    const after = document.createElement("style");
    after.textContent = ".after { color: green; }";
    document.head.append(after);
    added.push(after);
    await settled();
    expect(page.documentElement.hasAttribute("data-octant-reduced-motion")).toBe(false);
    expect(page.head.textContent).not.toContain(".after");
  });

  it("gives the audience the look's faces the app's window holds, and those it adds later", () => {
    const app = fontFrame();
    const audience = fontFrame();
    installCanvasLookFonts(app.page);
    const mirror = mirrorPresentStyles(app.page, audience.page, "Launch — Present");
    // The bundled faces a look names, so a Fraunces heading is not set in Georgia.
    expect(audience.families).toEqual(app.families);
    expect(audience.families).toContain("Fraunces");

    // A face the look declares, resolved once the window has opened.
    const face = {
      family: "Source Serif 4",
      status: "resolved" as const,
      weight: "400",
      style: "normal" as const,
      mediaType: "font/woff2" as const,
      data: "d09GMgABAAAAAA==",
    };
    installCanvasLookDeclaredFaces([face], app.page);
    app.fonts.dispatchEvent(new Event("loadingdone"));
    expect(audience.families).toContain('"Octant look face source serif 4"');

    // Once Present closes, a face the app adds stays in the app's window.
    mirror.stop();
    const given = audience.families.length;
    installCanvasLookDeclaredFaces([{ ...face, weight: "700" }], app.page);
    app.fonts.dispatchEvent(new Event("loadingdone"));
    expect(app.families).toHaveLength(given + 1);
    expect(audience.families).toHaveLength(given);
    app.frame.remove();
    audience.frame.remove();
  });
});
