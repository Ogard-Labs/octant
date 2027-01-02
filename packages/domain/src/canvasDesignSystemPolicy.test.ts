import { describe, expect, it } from "vitest";
import {
  CANVAS_MAX_DESIGN_FONTS,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  decodeCanvasVersion,
  type CanvasVersion,
} from "@octant/contracts/canvas";
import { CHART_SCALE_ROLE_IDS, getDefaultToken } from "@octant/theme";
import {
  admitCanvasDesignSystemApply,
  canvasDesignSystemProperties,
  canvasDesignSystemSeries,
  canvasDesignWearingLook,
  canvasLookFrameTheme,
} from "./canvasDesignSystemPolicy";
import { referencedBundledDesignFonts } from "./canvasDesignLayerPolicy";
import { canvasLookDesignSystem } from "./canvasLooks";

const ids = {
  canvas: "11111111-1111-4111-8111-111111111111",
  version: "22222222-2222-4222-8222-222222222222",
  nextVersion: "33333333-3333-4333-8333-333333333333",
  project: "44444444-4444-4444-8444-444444444444",
  thread: "55555555-5555-4555-8555-555555555555",
  provider: "66666666-6666-4666-8666-666666666666",
  actor: "77777777-7777-4777-8777-777777777777",
} as const;
const actor = { kind: "local-user" as const, actorId: ids.actor };
const now = "2026-08-01T21:00:00.000Z" as never;

const acme = {
  name: "Acme",
  source: "DESIGN.md",
  brand: { "color-primary": "#1a73e8", "color-secondary": "#0b8043", "color-chart-3": "#f9ab00" },
};
const site = { name: "Site", source: "apps/site/DESIGN.md", brand: { "color-primary": "#7c3aed" } };

function version(definitionExtras: Record<string, unknown> = {}): CanvasVersion {
  return decodeCanvasVersion({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId: ids.canvas,
    versionId: ids.version,
    sequence: 1,
    definition: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Launch review",
      provenance: {
        mode: "work",
        hostId: "local",
        projectId: ids.project,
        threadId: ids.thread,
        actor,
        providerInstanceId: ids.provider,
        modelId: "octant-test-model",
        createdAt: now,
      },
      sourceManifest: [],
      blocks: [
        {
          blockId: "signups",
          schemaVersion: 1,
          kind: "metric",
          label: "Weekly signups",
          value: 1284,
        },
        {
          blockId: "cover",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "design",
          title: "Cover",
          size: "slide",
          theme: "brand",
          brand: acme.brand,
          frames: [{ frameId: "one", title: "One", html: "<h1>Launch</h1>" }],
        },
        {
          blockId: "own",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "design",
          title: "Own palette",
          size: "phone",
          frames: [{ frameId: "one", title: "One", html: "<p>Mine</p>" }],
        },
      ],
      ...definitionExtras,
    },
    createdBy: actor,
    createdAt: now,
  });
}

function apply(designSystem: unknown, resolved: typeof acme | undefined, current = version()) {
  return admitCanvasDesignSystemApply(
    {
      kind: "canvas-design-system-apply",
      canvasId: ids.canvas,
      versionId: ids.nextVersion,
      actor,
      expectedSequence: current.sequence,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      issuedAt: now,
      designSystem,
    },
    current,
    resolved,
    now,
  );
}

describe("a Canvas's design system", () => {
  it("gives typed blocks its chart palette, led by its primary and secondary colours", () => {
    expect(canvasDesignSystemSeries(acme.brand)).toEqual([
      "#1a73e8",
      "#0b8043",
      "#f9ab00",
      undefined,
      undefined,
      undefined,
    ]);
    expect(canvasDesignSystemProperties(acme)).toEqual([
      ["--oct-series-1", "#1a73e8"],
      ["--oct-series-2", "#0b8043"],
      ["--oct-series-3", "#f9ab00"],
      ["--oct-accent", "#1a73e8"],
    ]);
    // A chart palette the file names wins over the primary colour.
    expect(
      canvasDesignSystemSeries({ "color-primary": "#111111", "color-chart-1": "#222222" })[0],
    ).toBe("#222222");
  });

  it("gives typed blocks every role of a look, on the look's own scheme", () => {
    const properties = new Map(
      canvasDesignSystemProperties({
        brand: {
          "color-scheme": "dark",
          "color-background": "#101014",
          "color-text": "#f4f4f5",
          "color-primary": "#7dd3fc",
          "color-chart-1": "#f97316",
          "color-warning": "#facc15",
          "font-heading": "Fraunces, serif",
          "font-body": "Geist, sans-serif",
        },
      }),
    );
    expect(properties.get("color-scheme")).toBe("dark");
    expect(properties.get("--oct-bg")).toBe("#101014");
    expect(properties.get("--octant-workspace")).toBe("#101014");
    expect(properties.get("--oct-fg")).toBe("#f4f4f5");
    expect(properties.get("--oct-series-1")).toBe("#f97316");
    expect(properties.get("--oct-accent")).toBe("#7dd3fc");
    expect(properties.get("--octant-warning-text")).toBe("#facc15");
    expect(properties.get("--oct-font-heading")).toBe("Fraunces, serif");
    expect(properties.get("--oct-font-body")).toBe("Geist, sans-serif");
    // What the app derives from its own ink is restated from the look's, and the
    // recess it mixes from its control is the one of the look's scheme.
    expect(properties.get("--oct-fill-2")).toContain("color-mix");
    expect(properties.get("--octant-well")).toBe("rgb(0 0 0 / 34%)");
    expect(properties.get("--oct-chart-grid")).toContain("#101014");
    // The stylesheets mix gridlines, card edges and bar tracks from this ink.
    expect(properties.get("--oct-wash-ink")).toBe(properties.get("--oct-fg-strong"));
    // A link is blue in the shade of the look's scheme, whatever the window's.
    expect(properties.get("--oct-link")).toBe("#4493f8");
    // The app's shared controls read these at the root, so a look restates them.
    expect(properties.get("--foreground")).toBe("#f4f4f5");
    expect(properties.get("--background")).toBe("#101014");
    expect(properties.get("--input")).toBe(properties.get("--oct-border"));
    // A role the look leaves out comes from its scheme's base.
    expect(properties.get("--oct-surface")).toBe("#1c1c21");
    for (const [, value] of properties) expect(value).not.toMatch(/[;{}<>]/);
  });

  it("gives every chart the six series the window draws a look's charts in", () => {
    const brand = {
      "color-scheme": "dark",
      "color-background": "#101014",
      "color-text": "#f4f4f5",
      "color-primary": "#7dd3fc",
      "color-chart-2": "#f97316",
    };
    const series = canvasDesignSystemSeries(brand);
    const inWindow = new Map(canvasDesignSystemProperties({ brand }));
    expect(series).toHaveLength(6);
    expect(series[0]).toBe("#7dd3fc");
    expect(series[1]).toBe("#f97316");
    // Those the look leaves out come from its scheme's base, as in the window.
    series.forEach((value, index) => {
      expect(value).toBeDefined();
      expect(value).toBe(inWindow.get(`--oct-series-${String(index + 1)}`));
    });
    // A look with no primary colour leads with its scheme's accent, as a value.
    const plain = canvasDesignSystemSeries({ "color-scheme": "dark" });
    expect(plain[0]).toMatch(/^#[0-9a-f]{6}$/i);
    expect(plain.every((value) => value !== undefined && !value.includes("var("))).toBe(true);
  });

  it("draws ordered data in the scale of the look's scheme, whatever the window's", () => {
    const scale = (scheme: "light" | "dark") =>
      new Map(canvasDesignSystemProperties(canvasLookDesignSystem("editorial", scheme)));
    for (const id of CHART_SCALE_ROLE_IDS) {
      expect(scale("dark").get(`--octant-${id}`)).toBe(getDefaultToken(id, "dark"));
      expect(scale("light").get(`--octant-${id}`)).toBe(getDefaultToken(id, "light"));
    }
  });

  it("draws a workspace-themed design in the look, and leaves other design systems to the window", () => {
    const theme = canvasLookFrameTheme({
      brand: { "color-scheme": "dark", "color-background": "#101014", "font-heading": "Fraunces" },
    });
    expect(theme?.scheme).toBe("dark");
    const tokens = new Map(theme?.tokens);
    expect(tokens.get("--oct-bg")).toBe("#101014");
    expect(tokens.get("--oct-font-heading")).toBe("Fraunces");
    // Only frame tokens are handed over, never the app's own roles.
    expect(tokens.has("--octant-workspace")).toBe(false);
    expect(canvasLookFrameTheme(acme)).toBeUndefined();
    expect(canvasLookFrameTheme(undefined)).toBeUndefined();
  });

  it("names the look's faces for a workspace-themed design drawn in it", () => {
    const frameTheme = canvasLookFrameTheme(canvasLookDesignSystem("editorial", "light"));
    const themed = { theme: "workspace", frames: [{ html: "<p>Hi</p>" }] };
    expect(referencedBundledDesignFonts(themed)).not.toContain("Fraunces");
    const faces = referencedBundledDesignFonts({ ...themed, frameTheme });
    expect(faces).toContain("Fraunces");
    expect(faces).toContain("Plus Jakarta Sans");
    // A design in its own brand keeps its own faces, whatever the Canvas wears.
    expect(
      referencedBundledDesignFonts({
        theme: "brand",
        brand: { "font-body": "Georgia" },
        frameTheme,
      }),
    ).toEqual([]);
  });

  it("lets a look's stacks name the faces it declares, in typed blocks and themed designs", () => {
    const look = {
      brand: {
        "color-scheme": "light",
        "font-heading": "'Source Serif 4', Georgia, serif",
        "font-body": "Inter Tight, system-ui, sans-serif",
      },
      fonts: [
        { family: "Source Serif 4", source: { kind: "google-font" as const } },
        {
          family: "Inter Tight",
          source: { kind: "project-file" as const, path: "fonts/inter-tight.woff2" },
        },
      ],
    };
    const properties = new Map(canvasDesignSystemProperties(look));
    expect(properties.get("--oct-font-heading")).toBe("'Source Serif 4', Georgia, serif");
    expect(properties.get("--oct-font-body")).toBe("Inter Tight, system-ui, sans-serif");
    const frame = new Map(canvasLookFrameTheme(look)?.tokens);
    expect(frame.get("--oct-font-heading")).toBe("'Source Serif 4', Georgia, serif");
    // Undeclared, the same stacks fall back to the base faces.
    const bare = new Map(canvasDesignSystemProperties({ brand: look.brand }));
    expect(bare.get("--oct-font-heading") ?? "").not.toContain("Source Serif 4");
    expect(bare.get("--oct-font-body")).not.toContain("Inter Tight");
  });

  it("hands a look's faces to the brand designs it dresses, replacing the last look's", () => {
    const font = (family: string) => ({ family, source: { kind: "google-font" as const } });
    const cover = version().definition.blocks.find((block) => block.blockId === "cover");
    if (cover?.kind !== "design") throw new Error("no cover");
    const own = { ...cover, fonts: [font("Caveat")] };
    const first = canvasDesignWearingLook(own, {
      brand: { "color-scheme": "light", "font-heading": "'Lora', serif" },
      fonts: [font("Lora")],
    });
    expect(first.fonts?.map((entry) => entry.family)).toEqual(["Caveat", "Lora"]);
    const second = canvasDesignWearingLook(
      first,
      { brand: { "color-scheme": "dark" }, fonts: [font("Manrope")] },
      { fonts: [font("Lora")] },
    );
    expect(second.fonts?.map((entry) => entry.family)).toEqual(["Caveat", "Manrope"]);
    expect(second.brand).toEqual({ "color-scheme": "dark" });
    // A design in its own palette keeps its own faces.
    const mine = version().definition.blocks.find((block) => block.blockId === "own");
    expect(canvasDesignWearingLook(mine!, { brand: {}, fonts: [font("Lora")] })).toBe(mine);
    // The design never holds more faces than a design may declare.
    const many = Array.from({ length: CANVAS_MAX_DESIGN_FONTS + 3 }, (_, index) =>
      font(`Face ${String(index)}`),
    );
    expect(
      canvasDesignWearingLook(own, { brand: { "color-scheme": "light" }, fonts: many }).fonts,
    ).toHaveLength(CANVAS_MAX_DESIGN_FONTS);
  });

  it("writes no property a value could escape from", () => {
    expect(
      canvasDesignSystemProperties({ brand: { "color-primary": "red; } body { display: none" } }),
    ).toEqual([]);
    expect(canvasDesignSystemProperties(undefined)).toEqual([]);
  });

  it("is refused under a schema version that predates it", () => {
    const current = version({ designSystem: acme });
    expect(() => decodeCanvasDefinition({ ...current.definition, schemaVersion: 27 })).toThrow(
      /design system requires artifact schema version 28/,
    );
  });

  it("swaps the whole document to another design system, redrawing brand designs and leaving others", () => {
    const result = apply(
      { folder: "/p", path: "apps/site/DESIGN.md" },
      { ...site, brand: site.brand } as never,
      version({ designSystem: acme }),
    );
    if (result.kind !== "accepted") throw new Error(result.message);
    expect(result.next.sequence).toBe(2);
    expect(result.next.definition.designSystem).toEqual(site);
    const designs = result.next.definition.blocks.filter((block) => block.kind === "design");
    expect(designs.map((block) => (block.kind === "design" ? block.brand : undefined))).toEqual([
      site.brand,
      undefined,
    ]);
  });

  it("stops following a design system without touching a design's own brand", () => {
    const result = apply(null, undefined, version({ designSystem: acme }));
    if (result.kind !== "accepted") throw new Error(result.message);
    expect(result.next.definition).not.toHaveProperty("designSystem");
    const cover = result.next.definition.blocks.find((block) => block.blockId === "cover");
    expect(cover?.kind === "design" ? cover.brand : undefined).toEqual(acme.brand);
  });

  it("refuses a stale head, an unresolved file, and switching off what is already off", () => {
    const current = version();
    expect(
      admitCanvasDesignSystemApply(
        {
          kind: "canvas-design-system-apply",
          canvasId: ids.canvas,
          versionId: ids.nextVersion,
          actor,
          expectedSequence: 7,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          issuedAt: now,
          designSystem: null,
        },
        current,
        undefined,
        now,
      ),
    ).toMatchObject({ code: "stale-version" });
    expect(apply({ folder: "/p", path: "DESIGN.md" }, undefined)).toMatchObject({
      code: "malformed-request",
    });
    expect(apply(null, undefined)).toMatchObject({ code: "malformed-request" });
  });
});
