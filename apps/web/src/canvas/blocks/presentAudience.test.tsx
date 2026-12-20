import { afterEach, describe, expect, it } from "vitest";
import { mirrorPresentStyles } from "./presentAudience";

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
});
