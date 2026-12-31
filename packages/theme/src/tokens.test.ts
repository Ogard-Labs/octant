import { describe, expect, it } from "vitest";
import {
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  THEME_TOKEN_ROLES,
  getDefaultToken,
  getRoleDefinition,
  MONO_STYLE_TOKENS,
  isKnownThemeTokenRole,
} from "./tokens";
import { contrastRatio, parseHexColor } from "./color";
import { meetsContrast } from "./contrast";

describe("theme semantic token catalog", () => {
  it("covers every required token category from the approved design", () => {
    const categories = new Set(THEME_TOKEN_ROLES.map((role) => role.category));
    expect(categories).toContain("foundation");
    expect(categories).toContain("surface");
    expect(categories).toContain("control");
    expect(categories).toContain("border");
    expect(categories).toContain("text");
    expect(categories).toContain("focus");
    expect(categories).toContain("accent");
    expect(categories).toContain("status");
    expect(categories).toContain("diff");
    expect(categories).toContain("palette");
    expect(categories).toContain("chart");
  });

  it("keeps every chart scale step clear of the workspace it is drawn on", () => {
    // A scale step is a graphical mark, so it carries the 3:1 non-text
    // contract, not the text one. The workspace is the stricter ground in both
    // modes, so a step that clears it clears every surface a chart sits on.
    const chartRoleIds = THEME_TOKEN_ROLES.filter((role) => role.category === "chart").map(
      (role) => role.id,
    );
    expect(chartRoleIds).toEqual([
      "chart-sequential-1",
      "chart-sequential-2",
      "chart-sequential-3",
      "chart-sequential-4",
      "chart-sequential-5",
      "chart-diverging-1",
      "chart-diverging-2",
      "chart-diverging-3",
      "chart-diverging-4",
      "chart-diverging-5",
    ]);
    for (const role of THEME_TOKEN_ROLES.filter((item) => item.category === "chart")) {
      expect(
        meetsContrast(
          role.defaultLight,
          DEFAULT_LIGHT_TOKENS["workspace"] ?? "#ffffff",
          "non-text",
        ),
      ).toBe(true);
      expect(
        meetsContrast(role.defaultDark, DEFAULT_DARK_TOKENS["workspace"] ?? "#1a1a1a", "non-text"),
      ).toBe(true);
    }
  });

  it("covers application foundation, navigation, editor, terminal, diff, focus, and status surfaces", () => {
    const ids = new Set(THEME_TOKEN_ROLES.map((role) => role.id));
    for (const required of [
      "app-background",
      "chrome",
      "sidebar",
      "workspace",
      "floating",
      "border",
      "text-primary",
      "text-secondary",
      "text-muted",
      "focus-ring",
      "selection",
      "accent",
      "accent-foreground",
      "success-text",
      "warning-text",
      "progress-text",
      "danger-text",
      "addition-text",
      "deletion-text",
    ]) {
      expect(ids).toContain(required);
    }
  });

  it("draws warning in ember by default and keeps a neutral trio for Mono", () => {
    const hue = (hex: string) => {
      const { r, g, b } = parseHexColor(hex);
      return Math.max(r, g, b) - Math.min(r, g, b);
    };
    for (const id of ["warning-surface", "warning-border", "warning-text"] as const) {
      for (const hex of [getRoleDefinition(id).defaultLight, getRoleDefinition(id).defaultDark]) {
        expect(hue(hex)).toBeGreaterThan(25);
      }
      for (const mode of ["light", "dark"] as const) {
        // The neutrals carry the palette's faint lean, never a hue.
        expect(hue(MONO_STYLE_TOKENS[mode][id]!)).toBeLessThanOrEqual(17);
      }
    }
  });

  it("publishes unique role ids", () => {
    const ids = THEME_TOKEN_ROLES.map((role) => role.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("provides valid six-digit hex defaults for every role in both modes", () => {
    for (const role of THEME_TOKEN_ROLES) {
      expect(() => parseHexColor(role.defaultLight)).not.toThrow();
      expect(() => parseHexColor(role.defaultDark)).not.toThrow();
    }
  });

  it("default token maps match the catalog defaults", () => {
    for (const role of THEME_TOKEN_ROLES) {
      expect(DEFAULT_LIGHT_TOKENS[role.id]).toBe(role.defaultLight);
      expect(DEFAULT_DARK_TOKENS[role.id]).toBe(role.defaultDark);
    }
  });

  it("resolves default tokens by mode", () => {
    expect(getDefaultToken("accent", "light")).toBe(getRoleDefinition("accent").defaultLight);
    expect(getDefaultToken("accent", "dark")).toBe(getRoleDefinition("accent").defaultDark);
  });

  it("draws one quiet ladder from the sidebar to the control in both modes", () => {
    expect(DEFAULT_LIGHT_TOKENS).toMatchObject({
      sidebar: "#f1efe9",
      workspace: "#fdfcf9",
      floating: "#ffffff",
      control: "#efede6",
    });
    expect(DEFAULT_DARK_TOKENS).toMatchObject({
      sidebar: "#0d0e11",
      workspace: "#131417",
      floating: "#1e1f24",
      control: "#24252a",
    });
    // Warm paper by day and a near-black by night: each ladder leans one way.
    for (const role of ["sidebar", "workspace", "control", "control-hover", "border"]) {
      const day = parseHexColor(DEFAULT_LIGHT_TOKENS[role]!);
      const night = parseHexColor(DEFAULT_DARK_TOKENS[role]!);
      expect(day.r, role).toBeGreaterThan(day.b);
      expect(night.b, role).toBeGreaterThanOrEqual(night.r);
    }
  });

  it("draws controls in ink, so the one colour at rest is what waits for the person", () => {
    const spread = (hex: string) => {
      const { r, g, b } = parseHexColor(hex);
      return Math.max(r, g, b) - Math.min(r, g, b);
    };
    for (const tokens of [DEFAULT_LIGHT_TOKENS, DEFAULT_DARK_TOKENS]) {
      for (const role of ["accent", "accent-text", "focus-ring"]) {
        expect(spread(tokens[role]!), role).toBeLessThanOrEqual(5);
      }
      expect(spread(tokens["warning-text"]!)).toBeGreaterThan(90);
      expect(meetsContrast(tokens["accent-foreground"]!, tokens["accent"]!, "normal-text")).toBe(
        true,
      );
    }
  });

  it("keeps the page a visible step below the workspace it holds", () => {
    expect(DEFAULT_DARK_TOKENS["app-background"]).not.toBe(DEFAULT_DARK_TOKENS["workspace"]);
    expect(DEFAULT_LIGHT_TOKENS["app-background"]).not.toBe(DEFAULT_LIGHT_TOKENS["workspace"]);
  });

  it("treats floating and workspace as decorative depth surfaces, not UI contrast pairs", () => {
    const floating = getRoleDefinition("floating");

    // The two surfaces form a subtle depth ladder. Neither one carries text or
    // a control boundary by itself, so WCAG's 3:1 UI-mark contract does not
    // apply to their fill-to-fill relationship.
    expect(floating.contrastTarget).toBeUndefined();
    expect(floating.contrastLevel).toBeUndefined();
    // White on paper: in light the edge and the shadow part a float from the page.
    expect(DEFAULT_LIGHT_TOKENS.floating).toBe("#ffffff");
    expect(DEFAULT_DARK_TOKENS.floating).not.toBe(DEFAULT_DARK_TOKENS.workspace);
  });

  it("keeps focus distinguishable from body text in both modes", () => {
    expect(DEFAULT_DARK_TOKENS["focus-ring"]).not.toBe(DEFAULT_DARK_TOKENS["text-primary"]);
    expect(DEFAULT_LIGHT_TOKENS["focus-ring"]).not.toBe(DEFAULT_LIGHT_TOKENS["text-primary"]);
  });

  it("keeps the accent's own words legible in each mode", () => {
    expect(DEFAULT_LIGHT_TOKENS["accent"]).not.toBe(DEFAULT_DARK_TOKENS["accent"]);
    expect(
      meetsContrast(
        DEFAULT_LIGHT_TOKENS["accent-text"]!,
        DEFAULT_LIGHT_TOKENS["sidebar"]!,
        "normal-text",
      ),
    ).toBe(true);
    expect(
      meetsContrast(
        DEFAULT_DARK_TOKENS["accent-text"]!,
        DEFAULT_DARK_TOKENS["workspace"]!,
        "normal-text",
      ),
    ).toBe(true);
    expect(
      meetsContrast(
        DEFAULT_DARK_TOKENS["accent-foreground"]!,
        DEFAULT_DARK_TOKENS["accent"]!,
        "normal-text",
      ),
    ).toBe(true);
  });

  it("contrast targets reference known roles", () => {
    for (const role of THEME_TOKEN_ROLES) {
      if (role.contrastTarget !== undefined) {
        expect(isKnownThemeTokenRole(role.contrastTarget)).toBe(true);
      }
    }
  });

  it("keeps every palette choice legible on the sidebar in both modes", () => {
    const palette = THEME_TOKEN_ROLES.filter((role) => role.category === "palette");
    expect(palette.map((role) => role.id)).toEqual([
      "palette-red",
      "palette-orange",
      "palette-yellow",
      "palette-green",
      "palette-teal",
      "palette-blue",
      "palette-purple",
      "palette-pink",
    ]);
    for (const role of palette) {
      expect(role.contrastTarget).toBe("sidebar");
      expect(role.defaultLight).not.toBe(role.defaultDark);
      expect(meetsContrast(role.defaultLight, DEFAULT_LIGHT_TOKENS["sidebar"]!, "ui")).toBe(true);
      expect(meetsContrast(role.defaultDark, DEFAULT_DARK_TOKENS["sidebar"]!, "ui")).toBe(true);
    }
  });

  it("keeps accent legible as text through the dedicated accent-text role", () => {
    const role = getRoleDefinition("accent-text");
    expect(role.category).toBe("accent");
    expect(role.contrastTarget).toBe("workspace");
    expect(role.contrastLevel).toBe("normal-text");
    expect(
      meetsContrast(role.defaultLight, DEFAULT_LIGHT_TOKENS["workspace"]!, "normal-text"),
    ).toBe(true);
    expect(meetsContrast(role.defaultDark, DEFAULT_DARK_TOKENS["workspace"]!, "normal-text")).toBe(
      true,
    );
  });

  it("draws five ink steps that each sit quieter than the one above, in both modes", () => {
    const steps = ["text-strong", "text-primary", "text-secondary", "text-muted", "text-faint"];
    for (const [mode, tokens] of [
      ["light", DEFAULT_LIGHT_TOKENS],
      ["dark", DEFAULT_DARK_TOKENS],
    ] as const) {
      const ratios = steps.map((step) => contrastRatio(tokens[step]!, tokens["workspace"]!));
      for (let index = 1; index < ratios.length; index += 1) {
        expect(ratios[index], `${mode} ${steps[index]}`).toBeLessThan(ratios[index - 1]!);
      }
    }
    expect(DEFAULT_DARK_TOKENS).toMatchObject({
      "text-strong": "#f4f3f0",
      "text-primary": "#d8d7d3",
      "text-secondary": "#aaaaae",
      "text-muted": "#8f8f95",
      "text-faint": "#63646a",
    });
    expect(DEFAULT_LIGHT_TOKENS).toMatchObject({
      "text-strong": "#1c1b18",
      "text-primary": "#37352f",
      "text-secondary": "#55524a",
      "text-muted": "#6b685f",
      "text-faint": "#a39f95",
    });
  });

  it("keeps meta text readable on the sheet and on the sidebar's ground", () => {
    for (const id of ["text-strong", "text-primary", "text-secondary", "text-muted"] as const) {
      const role = getRoleDefinition(id);
      expect(role.contrastLevel).toBe("normal-text");
      for (const surface of ["workspace", "sidebar"] as const) {
        expect(
          meetsContrast(role.defaultLight, DEFAULT_LIGHT_TOKENS[surface]!, "normal-text"),
        ).toBe(true);
        expect(meetsContrast(role.defaultDark, DEFAULT_DARK_TOKENS[surface]!, "normal-text")).toBe(
          true,
        );
      }
    }
  });

  it("holds danger text to normal-text contrast on the floating surface it actually sits on", () => {
    const role = getRoleDefinition("danger-text");
    expect(role.contrastTarget).toBe("floating");
    expect(meetsContrast(role.defaultLight, DEFAULT_LIGHT_TOKENS["floating"]!, "normal-text")).toBe(
      true,
    );
    expect(meetsContrast(role.defaultDark, DEFAULT_DARK_TOKENS["floating"]!, "normal-text")).toBe(
      true,
    );
  });

  it("rejects unknown token roles", () => {
    expect(isKnownThemeTokenRole("accent")).toBe(true);
    expect(isKnownThemeTokenRole("unknown-role")).toBe(false);
    expect(() => getRoleDefinition("unknown-role")).toThrow();
  });
});
