import { canvasDesignMarkupRefusal } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { studioIconMarkup } from "./studioAssets";

describe("Studio icons", () => {
  it("keeps only an icon's shape, which a static frame accepts as a layer", () => {
    const holder = document.createElement("div");
    holder.innerHTML =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" onload="x()" class="icon"><path d="M2 2h16v16H2z" fill-rule="evenodd" style="color:red" onclick="y()"/><script>z()</script></svg>';
    const svg = holder.querySelector("svg");
    if (svg === null) throw new Error("Expected an svg.");
    const markup = studioIconMarkup(svg, 'Star"<');
    expect(markup).toBe(
      '<svg viewBox="0 0 20 20" width="32" height="32" fill="currentColor" role="img" aria-label="Star"><path d="M2 2h16v16H2z" fill-rule="evenodd"/></svg>',
    );
    expect(canvasDesignMarkupRefusal(markup ?? "")).toBe(undefined);
    const empty = document.createElement("div");
    empty.innerHTML = '<svg viewBox="0 0 20 20"><circle r="4"/></svg>';
    expect(studioIconMarkup(empty.firstElementChild ?? empty, "x")).toBe(undefined);
  });
});
