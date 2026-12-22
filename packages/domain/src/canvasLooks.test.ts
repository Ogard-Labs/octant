import { describe, expect, it } from "vitest";
import { CANVAS_BRAND_SCHEMES, canvasBrandUsesLookFields } from "@octant/contracts/canvas";
import { CHART_SERIES_WARNING_DISTANCE, oklabDistance, readsAsAmber } from "@octant/theme";
import {
  CANVAS_LOOK_IDS,
  CANVAS_LOOKS,
  canvasContrastRatio,
  canvasLookFaceRules,
  canvasLookDesignSystem,
  canvasLookOf,
  canvasPaperLook,
  checkCanvasLook,
} from "./canvasLooks";
import { designBrandDeclarations } from "./canvasDesignFrameKit";

describe("Octant's looks", () => {
  it("ships the six looks, each with a light and a dark scheme", () => {
    expect(CANVAS_LOOKS.map((look) => look.id)).toEqual([...CANVAS_LOOK_IDS]);
    for (const look of CANVAS_LOOKS) {
      for (const scheme of CANVAS_BRAND_SCHEMES) {
        expect(look.schemes[scheme]["color-scheme"]).toBe(scheme);
        expect(canvasBrandUsesLookFields(look.schemes[scheme])).toBe(true);
      }
    }
  });

  it.each(
    CANVAS_LOOKS.flatMap((look) =>
      CANVAS_BRAND_SCHEMES.map((scheme) => [look.id, scheme, look] as const),
    ),
  )("%s in %s passes contrast, series, status-tone, and budget checks", (_id, scheme, look) => {
    expect(checkCanvasLook(look.schemes[scheme], look.textContrast)).toEqual([]);
  });

  it.each(
    CANVAS_LOOKS.flatMap((look) =>
      CANVAS_BRAND_SCHEMES.map((scheme) => [look.id, scheme, look] as const),
    ),
  )("%s in %s draws no chart series in amber or near its warning tone", (_id, scheme, look) => {
    // Amber means something is held, so a series never reads as a warning.
    const brand: Readonly<Record<string, string>> = look.schemes[scheme];
    const warning = brand["color-warning"] ?? "";
    for (let index = 1; index <= 6; index += 1) {
      const color = brand[`color-chart-${String(index)}`] ?? "";
      expect(readsAsAmber(color), `color-chart-${String(index)} ${color}`).toBe(false);
      expect(
        oklabDistance(color, warning),
        `color-chart-${String(index)} ${color}`,
      ).toBeGreaterThanOrEqual(CHART_SERIES_WARNING_DISTANCE);
    }
  });

  it("holds High contrast to 7:1 text", () => {
    const highContrast = CANVAS_LOOKS.find((look) => look.id === "high-contrast");
    expect(highContrast?.textContrast).toBe(7);
  });

  it("writes every token of every look into a frame's stylesheet", () => {
    for (const look of CANVAS_LOOKS) {
      for (const scheme of CANVAS_BRAND_SCHEMES) {
        const css = designBrandDeclarations(look.schemes[scheme]);
        for (const name of Object.keys(look.schemes[scheme])) {
          expect(css).toContain(`--brand-${name}:`);
        }
        expect(css).toContain("--oct-font-heading:");
      }
    }
  });

  it("makes a design system from a look that names its preset", () => {
    const system = canvasLookDesignSystem("editorial", "dark");
    expect(system?.name).toBe("Editorial");
    expect(system?.brand["color-scheme"]).toBe("dark");
    expect(canvasLookOf(system)).toBe("editorial");
    expect(canvasLookOf({ source: "DESIGN.md" })).toBeUndefined();
    expect(canvasLookDesignSystem("neon", "dark")).toBeUndefined();
  });

  it("lends an Office export the look's faces, and paper colours even when worn dark", () => {
    const paper = {
      headingFont: "Fraunces",
      bodyFont: "Plus Jakarta Sans",
      monoFont: "Geist Mono",
      heading: "1F1A14",
      text: "1F1A14",
      link: "9A3412",
      rule: "DDD3C4",
      band: "F3EDE3",
    };
    expect(canvasPaperLook(canvasLookDesignSystem("editorial", "light"))).toEqual(paper);
    expect(canvasPaperLook(canvasLookDesignSystem("editorial", "dark"))).toEqual(paper);
    expect(
      canvasPaperLook({
        source: "DESIGN.md",
        brand: { "color-scheme": "dark", "color-text": "#fff", "font-body": "system-ui, Geist" },
      }),
    ).toEqual({ headingFont: "Geist", bodyFont: "Geist" });
    expect(
      canvasPaperLook({
        source: "DESIGN.md",
        brand: { "color-scheme": "light", "color-text": "#abc", "color-primary": "teal" },
      }),
    ).toEqual({ heading: "AABBCC", text: "AABBCC" });
    expect(canvasPaperLook({ source: "DESIGN.md", brand: { "color-text": "#111111" } })).toEqual(
      {},
    );
    expect(canvasPaperLook(undefined)).toEqual({});
  });

  it("writes a face rule only for the bundled faces a look names", () => {
    const editorial = canvasLookDesignSystem("editorial", "light");
    const rules = canvasLookFaceRules(editorial?.brand ?? {}, (file) => `/fonts/${file}`);
    expect(rules).toContain(
      'font-family: "Fraunces"; src: url("/fonts/fraunces-latin-wght-normal.woff2")',
    );
    expect(rules).toContain("fraunces-latin-wght-italic.woff2");
    expect(rules).toContain("plus-jakarta-sans-latin-wght-normal.woff2");
    expect(rules).toContain("geist-mono-latin-wght-normal.woff2");
    expect(rules).not.toContain('"Geist";');
    expect(canvasLookFaceRules({ "font-body": "'Geist', sans-serif" }, (file) => file)).toContain(
      'url("geist-latin-wght-normal.woff2")',
    );
    expect(canvasLookFaceRules({ "font-body": "Comic Neue" }, (file) => file)).toBe("");
  });

  it("reports what a look falls short on", () => {
    const findings = checkCanvasLook({
      "color-background": "#ffffff",
      "color-surface": "#ffffff",
      "color-text": "#bbbbbb",
      "color-success": "#00aa00",
      "color-warning": "#00aa00",
      "color-danger": "#cc0000",
      "font-body": "Comic Neue",
    });
    expect(findings.map((finding) => finding.check)).toEqual(
      expect.arrayContaining(["token", "scheme", "contrast", "distinct"]),
    );
    expect(canvasContrastRatio("#000", "#fff")).toBeCloseTo(21, 5);
    expect(canvasContrastRatio("oklch(50% 0 0)", "#fff")).toBeUndefined();
  });
});
