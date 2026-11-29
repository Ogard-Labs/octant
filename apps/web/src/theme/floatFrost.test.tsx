import { describe, expect, it } from "vitest";
import { installFloatFrost } from "./floatFrost";

describe("the float frost", () => {
  it("lays the blurred backdrop over a solid flood before it dims, once per document", () => {
    installFloatFrost();
    installFloatFrost();
    expect(document.querySelectorAll("svg.octant-float-frost")).toHaveLength(1);
    for (const id of ["octant-float-frost", "octant-float-frost-light"]) {
      const filter = document.getElementById(id);
      expect(filter?.getAttribute("color-interpolation-filters")).toBe("sRGB");
      const steps = [...(filter?.children ?? [])].map((step) => step.tagName);
      expect(steps).toEqual([
        "feFlood",
        "feGaussianBlur",
        "feMerge",
        "feColorMatrix",
        "feComponentTransfer",
      ]);
      // The flood first, the blur over it: the output is opaque, so neither the
      // sharp page nor the desktop comes through the float.
      const merged = [...(filter?.querySelectorAll("feMergeNode") ?? [])].map((node) =>
        node.getAttribute("in"),
      );
      expect(merged).toEqual(["ground", "frost"]);
      expect(filter?.querySelector("feGaussianBlur")?.getAttribute("stdDeviation")).toBe("40");
    }
  });
});
