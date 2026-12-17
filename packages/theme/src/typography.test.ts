import { DEFAULT_THEME_SETTINGS, type ThemeTypography } from "@octant/contracts/theme";
import { describe, expect, it } from "vitest";
import {
  GEIST_UI_FAMILY,
  DEFAULT_EDITOR_TYPOGRAPHY,
  DEFAULT_TERMINAL_TYPOGRAPHY,
  DEFAULT_UI_TYPOGRAPHY,
  SYSTEM_UI_FAMILY,
  resolveTypographyProjection,
  savedUiFamily,
} from "./typography";

describe("typography projections", () => {
  it("ships the platform face at 14px as the default interface face", () => {
    expect(DEFAULT_UI_TYPOGRAPHY).toEqual({
      fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      fontSize: 14,
      fontWeight: 400,
    });
    expect(DEFAULT_EDITOR_TYPOGRAPHY).toMatchObject({
      fontFamily:
        "'Geist Mono Variable', 'SF Mono', 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace",
      fontSize: 13,
      fontWeight: 400,
      lineHeight: 1.5,
      fontLigatures: true,
    });
    expect(DEFAULT_TERMINAL_TYPOGRAPHY).toMatchObject({
      fontFamily: "'Geist Mono Variable', 'SF Mono', Menlo, 'Symbols Nerd Font Mono', monospace",
      fontSize: 12,
      fontWeight: 400,
      lineHeight: 1.4,
      fontLigatures: false,
    });
  });

  it("keeps a saved 13px interface even after the default grows", () => {
    const typography = {
      ...DEFAULT_THEME_SETTINGS.typography,
      ui: { ...DEFAULT_THEME_SETTINGS.typography.ui, size: 13, weight: 500 },
    };
    expect(resolveTypographyProjection(typography, []).ui).toMatchObject({
      fontSize: 13,
      fontWeight: 500,
    });
  });

  it("resolves UI, editor, and terminal families independently", () => {
    const resolved = resolveTypographyProjection(
      {
        ...DEFAULT_THEME_SETTINGS.typography,
        ui: { ...DEFAULT_THEME_SETTINGS.typography.ui, family: "Inter" },
        editor: { ...DEFAULT_THEME_SETTINGS.typography.editor, family: "Source Code Pro" },
        terminal: { ...DEFAULT_THEME_SETTINGS.typography.terminal, family: "Missing Terminal" },
      },
      ["Inter", "Source Code Pro"],
    );

    expect(resolved.ui.fontFamily).toBe("Inter");
    expect(resolved.editor.fontFamily).toBe("Source Code Pro");
    expect(resolved.terminal.fontFamily).toBe(DEFAULT_TERMINAL_TYPOGRAPHY.fontFamily);
    expect(resolved.typography.ui.family).toBe("Inter");
    expect(resolved.typography.editor.family).toBe("Source Code Pro");
    expect(resolved.typography.terminal.family).toBe(DEFAULT_TERMINAL_TYPOGRAPHY.fontFamily);
  });

  it("fails closed for invalid runtime values while preserving safe defaults", () => {
    const invalid = {
      ...DEFAULT_THEME_SETTINGS.typography,
      ui: { ...DEFAULT_THEME_SETTINGS.typography.ui, family: "url(https://bad.example/font.woff)" },
      editor: {
        ...DEFAULT_THEME_SETTINGS.typography.editor,
        size: 3.5,
        lineHeight: 4,
        weight: 901,
      },
      terminal: {
        ...DEFAULT_THEME_SETTINGS.typography.terminal,
        size: Number.NaN,
        lineHeight: Number.POSITIVE_INFINITY,
        weight: 200,
      },
    } as unknown as ThemeTypography;

    const resolved = resolveTypographyProjection(invalid, []);

    expect(resolved.ui).toEqual(DEFAULT_UI_TYPOGRAPHY);
    expect(resolved.editor).toMatchObject({
      fontSize: DEFAULT_EDITOR_TYPOGRAPHY.fontSize,
      lineHeight: DEFAULT_EDITOR_TYPOGRAPHY.lineHeight,
      fontWeight: DEFAULT_EDITOR_TYPOGRAPHY.fontWeight,
    });
    expect(resolved.terminal).toMatchObject({
      fontSize: DEFAULT_TERMINAL_TYPOGRAPHY.fontSize,
      lineHeight: DEFAULT_TERMINAL_TYPOGRAPHY.lineHeight,
      fontWeight: DEFAULT_TERMINAL_TYPOGRAPHY.fontWeight,
    });
  });

  it("keeps independent size, weight, line-height, and ligature projections", () => {
    const resolved = resolveTypographyProjection(
      {
        ...DEFAULT_THEME_SETTINGS.typography,
        ui: { ...DEFAULT_THEME_SETTINGS.typography.ui, size: 17, weight: 600 },
        editor: {
          ...DEFAULT_THEME_SETTINGS.typography.editor,
          size: 15,
          lineHeight: 2,
          weight: 500,
          ligatures: false,
        },
        terminal: {
          ...DEFAULT_THEME_SETTINGS.typography.terminal,
          size: 11,
          lineHeight: 1.2,
          weight: 300,
          ligatures: true,
        },
      },
      ["Inter", "JetBrains Mono"],
    );

    expect(resolved.ui).toMatchObject({ fontSize: 17, fontWeight: 600 });
    expect(resolved.editor).toMatchObject({
      fontSize: 15,
      lineHeight: 2,
      fontWeight: 500,
      fontLigatures: false,
    });
    expect(resolved.terminal).toMatchObject({
      fontSize: 11,
      lineHeight: 1.2,
      fontWeight: 300,
      fontLigatures: true,
    });
  });

  it("rejects font family values containing CSS braces or comment markers", () => {
    for (const unsafe of [
      "Inter} body { color: red",
      "Inter { color: red }",
      "Inter /* comment */",
      "Inter */ sans-serif",
    ]) {
      const resolved = resolveTypographyProjection(
        {
          ...DEFAULT_THEME_SETTINGS.typography,
          ui: { ...DEFAULT_THEME_SETTINGS.typography.ui, family: unsafe },
        },
        ["Inter"],
      );
      expect(resolved.ui.fontFamily).toBe(DEFAULT_UI_TYPOGRAPHY.fontFamily);
    }
  });
});

describe("interface face migration", () => {
  it("reads a saved system stack as the current default face", () => {
    const legacy: ThemeTypography = {
      ...DEFAULT_THEME_SETTINGS.typography,
      ui: {
        ...DEFAULT_THEME_SETTINGS.typography.ui,
        family: "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
      },
    };

    const projection = resolveTypographyProjection(legacy, []);

    expect(projection.ui.fontFamily).toBe(DEFAULT_THEME_SETTINGS.typography.ui.family);
  });

  it("moves people still on the old Geist default to the platform face, and keeps a Geist pick", () => {
    expect(
      savedUiFamily(
        "'Geist Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
      ),
    ).toBe(DEFAULT_THEME_SETTINGS.typography.ui.family);
    expect(savedUiFamily(GEIST_UI_FAMILY)).toBe(GEIST_UI_FAMILY);
  });

  it("keeps the system face for someone who picks System interface", () => {
    // The saved system stack above means "the default", so the picker's
    // System interface choice has to be a different string, or choosing it
    // would quietly give the person Geist.
    const chosen: ThemeTypography = {
      ...DEFAULT_THEME_SETTINGS.typography,
      ui: { ...DEFAULT_THEME_SETTINGS.typography.ui, family: SYSTEM_UI_FAMILY },
    };

    expect(resolveTypographyProjection(chosen, []).ui.fontFamily).toBe(SYSTEM_UI_FAMILY);
    expect(
      savedUiFamily("-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif"),
    ).toBe(DEFAULT_THEME_SETTINGS.typography.ui.family);
  });

  it("gives the bundled Geist to someone who picked the old Geist entry", () => {
    const picked: ThemeTypography = {
      ...DEFAULT_THEME_SETTINGS.typography,
      ui: { ...DEFAULT_THEME_SETTINGS.typography.ui, family: "Geist, system-ui, sans-serif" },
    };

    expect(resolveTypographyProjection(picked, []).ui.fontFamily).toBe(GEIST_UI_FAMILY);
  });

  it("keeps a deliberately chosen system stack", () => {
    const chosen: ThemeTypography = {
      ...DEFAULT_THEME_SETTINGS.typography,
      ui: { ...DEFAULT_THEME_SETTINGS.typography.ui, family: "'SF Pro Text', system-ui" },
    };

    expect(resolveTypographyProjection(chosen, []).ui.fontFamily).toBe("'SF Pro Text', system-ui");
  });
});

describe("code face migration", () => {
  it("reads the old default code and terminal stacks as today's bundled Geist Mono", () => {
    // That stack named a JetBrains face Octant never shipped, so it always fell
    // back to SF Mono; saved settings still hold it word for word.
    const saved: ThemeTypography = {
      ...DEFAULT_THEME_SETTINGS.typography,
      editor: {
        ...DEFAULT_THEME_SETTINGS.typography.editor,
        family:
          "'JetBrains Mono Variable', 'JetBrains Mono', 'SF Mono', 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace",
      },
      terminal: {
        ...DEFAULT_THEME_SETTINGS.typography.terminal,
        family:
          "'JetBrains Mono Variable', 'JetBrains Mono', 'SF Mono', Menlo, 'Symbols Nerd Font Mono', monospace",
      },
    };

    const projection = resolveTypographyProjection(saved, []);

    expect(projection.editor.fontFamily).toBe(DEFAULT_THEME_SETTINGS.typography.editor.family);
    expect(projection.terminal.fontFamily).toBe(DEFAULT_THEME_SETTINGS.typography.terminal.family);
    expect(projection.editor.fontFamily).toContain("Geist Mono Variable");
  });

  it("keeps a code face someone chose", () => {
    const chosen: ThemeTypography = {
      ...DEFAULT_THEME_SETTINGS.typography,
      editor: {
        ...DEFAULT_THEME_SETTINGS.typography.editor,
        family: "'JetBrains Mono', ui-monospace, monospace",
      },
    };

    expect(resolveTypographyProjection(chosen, []).editor.fontFamily).toBe(
      "'JetBrains Mono', ui-monospace, monospace",
    );
  });
});
