import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  CUSTOM_THEME_PRESET_ID,
  DEFAULT_THEME_SETTINGS,
  decodeAppBackground,
  decodeSidebarBackgroundId,
  decodeThemePresetId,
  decodeThemeSettings,
  type SidebarBackgroundMetadata,
  type ThemeSettings,
} from "@octant/contracts/theme";
import { DEFAULT_DARK_TOKENS, type ThemePreset } from "@octant/theme";
import { contributedThemePresetId } from "@octant/plugin-host/themes";
import type { BackgroundImageLibrary } from "../settings/AppBackgroundSettings";
import { PluginThemesContext } from "./pluginThemes";
import { ThemeAppearanceEditor } from "./ThemeAppearanceEditor";
import { glassGround } from "./ThemeSettingsProvider";
import type { ThemeController } from "./useThemeController";

function controller(): ThemeController {
  return {
    status: "ready",
    settings: DEFAULT_THEME_SETTINGS,
    draft: DEFAULT_THEME_SETTINGS,
    version: 1,
    error: undefined,
    hasDraftChanges: false,
    updateDraft: vi.fn(),
    applyPatch: vi.fn(async () => true),
    apply: vi.fn(async () => true),
    cancel: vi.fn(),
    reset: vi.fn(),
    importJson: vi.fn(),
    exportJson: vi.fn(() => undefined),
    exportTokens: vi.fn(() => undefined),
  };
}

/** The blocks each page's half of the theme editor draws. */
const BLOCKS_BY_PART = [
  ["look", ["Color scheme", "Accessibility", "Import or export theme"]],
  ["text", ["Typography"]],
] as const;

describe("ThemeAppearanceEditor", () => {
  it("starts flat and saves a chosen depth without changing the theme or density", async () => {
    const theme = controller();
    render(<ThemeAppearanceEditor part="look" controller={theme} />);
    const group = within(screen.getByRole("group", { name: "Depth" }));
    expect(group.getByRole("button", { name: "Flat" })).toHaveAttribute("aria-pressed", "true");
    for (const label of ["Subtle", "Raised"]) {
      fireEvent.click(group.getByRole("button", { name: label }));
      expect(theme.applyPatch).toHaveBeenLastCalledWith({ depth: label.toLowerCase() });
    }
  });

  it("keeps a depth saved before Flat became the default, in the choice and in the preview", async () => {
    for (const [depth, label] of [
      ["subtle", "Subtle"],
      ["raised", "Raised"],
    ] as const) {
      const theme = controller();
      const saved = { ...DEFAULT_THEME_SETTINGS, depth };
      const { unmount } = render(
        <ThemeAppearanceEditor
          part="look"
          controller={{ ...theme, settings: saved, draft: saved }}
        />,
      );
      const group = within(screen.getByRole("group", { name: "Depth" }));
      expect(group.getByRole("button", { name: label })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("group", { name: "Sample workspace" })).toHaveAttribute(
        "data-octant-depth",
        depth,
      );
      expect(theme.applyPatch).not.toHaveBeenCalled();
      fireEvent.click(group.getByRole("button", { name: "Flat" }));
      expect(theme.applyPatch).toHaveBeenLastCalledWith({ depth: "flat" });
      unmount();
    }
  });

  it("saves a chosen accent colour with dark ink on it, and Theme accent restores the preset", async () => {
    const applyPatch = vi.fn(async (_patch: Partial<ThemeSettings>) => true);
    const user = userEvent.setup();
    const { rerender } = render(
      <ThemeAppearanceEditor part="look" controller={{ ...controller(), applyPatch }} />,
    );

    expect(screen.getByRole("radio", { name: "Theme accent" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(screen.getByRole("radio", { name: "Clay" }));
    expect(applyPatch).toHaveBeenLastCalledWith({
      semanticOverrides: [
        { role: "accent", color: "#d06f4f", mode: "light" },
        { role: "accent-foreground", color: "#141414", mode: "light" },
        { role: "primary-foreground", color: "#141414", mode: "light" },
        { role: "accent", color: "#d97757", mode: "dark" },
        { role: "accent-foreground", color: "#141414", mode: "dark" },
        { role: "primary-foreground", color: "#141414", mode: "dark" },
      ],
    });

    const clay = {
      ...DEFAULT_THEME_SETTINGS,
      semanticOverrides: applyPatch.mock.lastCall?.[0]?.semanticOverrides ?? [],
    };
    rerender(
      <ThemeAppearanceEditor
        part="look"
        controller={{ ...controller(), applyPatch, settings: clay, draft: clay }}
      />,
    );
    expect(screen.getByRole("radio", { name: "Clay" })).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("radio", { name: "Theme accent" }));
    expect(applyPatch).toHaveBeenLastCalledWith({ semanticOverrides: [] });
  });

  it("shows the preset's own colour for Theme accent and restores it from Mono", async () => {
    const theme = controller();
    const draft = {
      ...DEFAULT_THEME_SETTINGS,
      mode: "light" as const,
      style: "mono" as const,
      lightPresetId: decodeThemePresetId("octant"),
    };
    render(<ThemeAppearanceEditor part="look" controller={{ ...theme, draft }} />);
    const swatch = screen.getByRole("radio", { name: "Theme accent" });
    expect(swatch.style.getPropertyValue("--settings-accent-swatch")).toBe("#d9a441");
    await userEvent.setup().click(swatch);
    expect(theme.applyPatch).toHaveBeenCalledWith({ style: "default", semanticOverrides: [] });
  });

  it("compares the other scheme and material inside the preview without saving or painting the window", async () => {
    const user = userEvent.setup();
    const theme = controller();
    const draft = { ...DEFAULT_THEME_SETTINGS, mode: "light" as const, glassTint: 83 };
    const rootPaint = document.documentElement.style.cssText;
    render(<ThemeAppearanceEditor part="look" controller={{ ...theme, draft }} />);
    const preview = within(screen.getByRole("group", { name: "Appearance preview" }));
    const sample = preview.getByRole("group", { name: "Sample workspace" });
    expect(preview.getByText("Preview only")).toBeVisible();
    const expand = preview.getByRole("button", { name: "Full preview" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    await user.click(expand);
    expect(expand).toHaveAttribute("aria-expanded", "true");
    // The window's two grounds, as each scheme paints them opaque and tints
    // them under Glass, and flat as the window is by default.
    const grounds = () =>
      ["workspace-base", "workspace", "sidebar", "glass-workspace"]
        .map((role) => sample.style.getPropertyValue(`--octant-${role}`))
        .concat(sample.style.getPropertyValue("--preview-glass-sidebar"));
    expect(grounds()).toEqual(["#fcfcfb", "#fcfcfb", "#efefec", "#ffffff", "#f2f2f0"]);
    expect(sample).toHaveAttribute("data-octant-depth", "flat");
    for (const text of ["Environment", "Files", "Ask first", "Run device tests?", "Context 32%"]) {
      expect(preview.getByText(text)).toBeVisible();
    }
    await user.click(preview.getByRole("button", { name: "Dark" }));
    expect(grounds()).toEqual(["#232322", "#232322", "#1b1b19", "#121214", "#0b0b0c"]);
    await user.click(preview.getByRole("button", { name: "Glass" }));
    expect(sample).toHaveAttribute("data-material", "glass");
    expect(preview.getByText("83%")).toBeVisible();
    // One density for both grounds, the same the window is painted at.
    expect(sample.style.getPropertyValue("--preview-ground")).toBe(`${glassGround("dark", 83)}%`);
    fireEvent.change(preview.getByRole("slider", { name: "Preview opacity" }), {
      target: { value: "54" },
    });
    expect(preview.getByText("54%")).toBeVisible();
    expect(sample.style.getPropertyValue("--preview-ground")).toBe(`${glassGround("dark", 54)}%`);
    await user.click(preview.getByRole("button", { name: "Opaque" }));
    expect(sample).toHaveAttribute("data-material", "opaque");
    await user.click(preview.getByRole("button", { name: "Compact preview" }));
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(sample.style.getPropertyValue("--octant-workspace-base")).toBe("#232322");
    expect(document.documentElement.style.cssText).toBe(rootPaint);
    expect(theme.applyPatch).not.toHaveBeenCalled();
  });

  it("opens Custom Light with validated seeds and keeps the palette on a refused edit", async () => {
    const user = userEvent.setup();
    const theme = controller();
    const draft = { ...DEFAULT_THEME_SETTINGS, mode: "light" as const };
    const { rerender } = render(
      <ThemeAppearanceEditor part="look" controller={{ ...theme, draft }} />,
    );
    await user.click(screen.getByLabelText("Light preset"));
    await user.click(await screen.findByRole("option", { name: "Custom" }));
    expect(theme.applyPatch).toHaveBeenCalledWith({
      lightPresetId: "custom",
      customThemeLight: expect.objectContaining({ ground: "#f8f8f7", contrast: "standard" }),
    });
    const custom = { ...draft, lightPresetId: decodeThemePresetId("custom") };
    rerender(<ThemeAppearanceEditor part="look" controller={{ ...theme, draft: custom }} />);
    const field = screen.getByLabelText("Light ink color");
    fireEvent.change(field, { target: { value: "#f8f8f7" } });
    fireEvent.blur(field);
    expect(screen.getByRole("alert")).toHaveTextContent(/text-strong.*1.00/);
    expect(theme.applyPatch).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Soft" }));
    expect(theme.applyPatch).toHaveBeenLastCalledWith({
      customThemeLight: expect.objectContaining({ ink: "#0d0d0f", contrast: "soft" }),
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Light ink color")).toHaveValue("#0d0d0f");
  });

  it("previews a project and conversation in the current mode and keeps mode switching on the keyboard", async () => {
    const user = userEvent.setup();
    const theme = controller();
    const draft = { ...DEFAULT_THEME_SETTINGS, mode: "light" as const };
    const { rerender } = render(
      <ThemeAppearanceEditor part="look" controller={{ ...theme, draft }} />,
    );
    const preview = within(screen.getByRole("group", { name: "Appearance preview" }));
    expect(preview.getByRole("button", { name: "Light", pressed: true })).toBeVisible();
    expect(preview.getByText("Octant")).toBeVisible();
    expect(preview.getByText(/The tests passed/)).toBeVisible();
    screen.getByRole("radio", { name: "Light" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(theme.applyPatch).toHaveBeenCalledWith({ mode: "dark" });
    rerender(
      <ThemeAppearanceEditor
        part="look"
        controller={{ ...theme, draft: { ...draft, mode: "dark" } }}
      />,
    );
    expect(screen.getByRole("button", { name: "Dark", pressed: true })).toBeVisible();
  });

  it("keeps the current accent available when the full palette is folded away", async () => {
    const user = userEvent.setup();
    const applyPatch = vi.fn(async (_patch: Partial<ThemeSettings>) => true);
    const { rerender } = render(
      <ThemeAppearanceEditor part="look" controller={{ ...controller(), applyPatch }} />,
    );
    const palette = within(screen.getByRole("radiogroup", { name: "Accent color" }));
    expect(palette.getAllByRole("radio")).toHaveLength(6);
    const more = screen.getByRole("button", { name: "Show more accent colors" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    more.focus();
    await user.keyboard("{Enter}");
    expect(more).toHaveAttribute("aria-expanded", "true");
    await user.click(palette.getByRole("radio", { name: "Sky" }));
    const draft = { ...DEFAULT_THEME_SETTINGS, ...applyPatch.mock.lastCall?.[0] };
    rerender(
      <ThemeAppearanceEditor part="look" controller={{ ...controller(), applyPatch, draft }} />,
    );
    await user.click(more);
    expect(palette.queryByRole("radio", { name: "White" })).toBeNull();
    expect(palette.getByRole("radio", { name: "Sky" })).toHaveAttribute("aria-checked", "true");
  });

  it("draws the Mono swatch apart from White in both modes", async () => {
    const user = userEvent.setup();
    for (const mode of ["light", "dark"] as const) {
      const settings = { ...DEFAULT_THEME_SETTINGS, mode };
      const { unmount } = render(
        <ThemeAppearanceEditor
          part="look"
          controller={{ ...controller(), settings, draft: settings }}
        />,
      );
      await user.click(screen.getByRole("button", { name: "Show more accent colors" }));
      const paint = (name: string) =>
        screen.getByRole("radio", { name }).style.getPropertyValue("--settings-accent-swatch");
      expect(paint("Mono")).not.toBe(paint("White"));
      expect(paint("Mono")).toMatch(/linear-gradient/);
      unmount();
    }
  });

  it("offers Color and Mono styles, shows a stored Vivid row as Color, and lets the Mono swatch set Mono", async () => {
    const applyPatch = vi.fn(async (_patch: Partial<ThemeSettings>) => true);
    const user = userEvent.setup();
    const vivid = { ...DEFAULT_THEME_SETTINGS, style: "vivid" as const };
    render(
      <ThemeAppearanceEditor
        part="look"
        controller={{ ...controller(), applyPatch, settings: vivid, draft: vivid }}
      />,
    );
    expect(screen.getByRole("button", { name: "Color" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Mono" }));
    expect(applyPatch).toHaveBeenCalled();
  });

  it("keeps specialist fonts behind named disclosures and omits the obsolete ring control", async () => {
    const user = userEvent.setup();
    render(<ThemeAppearanceEditor part="text" controller={controller()} />);
    expect(screen.getByLabelText("Interface font")).toBeVisible();
    expect(screen.getByLabelText("Code font")).not.toBeVisible();
    expect(screen.getByLabelText("Terminal font family")).not.toBeVisible();
    await user.click(screen.getByText("Code typography", { selector: "summary span" }));
    expect(screen.getByLabelText("Code font")).toBeVisible();
    expect(screen.queryByLabelText("Focus ring color")).not.toBeInTheDocument();
  });

  it("saves appearance changes immediately without an Apply or Cancel bar", async () => {
    const user = userEvent.setup();
    const applyPatch = vi.fn(async () => true);
    render(
      <ThemeAppearanceEditor
        part="look"
        controller={{ ...controller(), applyPatch, hasDraftChanges: true }}
      />,
    );

    await user.click(screen.getByRole("radio", { name: "Light" }));
    expect(applyPatch).toHaveBeenCalledWith({ mode: "light" });
    expect(screen.queryByRole("button", { name: "Apply" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  });

  it("heads every Appearance and Text block the way the rest of Settings is headed", () => {
    // Appearance used to give each block its own card head — an h3 in a
    // section, a summary in a disclosure, a legend in a fieldset — so the page
    // did not read as the same surface as General. Every block now puts one
    // section label above one flat group.
    for (const [part, names] of BLOCKS_BY_PART) {
      const { unmount } = render(<ThemeAppearanceEditor part={part} controller={controller()} />);
      for (const name of names) {
        const block = screen.getByText(name).closest(".settings-card-section");
        expect(block, name).not.toBeNull();
        // The label is the block's own first child, and everything it labels sits
        // in the one group below it.
        expect(block?.firstElementChild?.textContent, name).toContain(name);
        expect(block?.querySelector(":scope > .setgroup"), name).not.toBeNull();
      }
      unmount();
    }
  });

  it("draws the look on Appearance and the typography on Text, and neither on the other's page", () => {
    for (const [part, names] of BLOCKS_BY_PART) {
      const { unmount } = render(<ThemeAppearanceEditor part={part} controller={controller()} />);
      const others = BLOCKS_BY_PART.filter(([other]) => other !== part).flatMap(([, n]) => n);
      for (const name of names) expect(screen.getByText(name), name).toBeVisible();
      for (const name of others) expect(screen.queryByText(name), name).not.toBeInTheDocument();
      unmount();
    }
  });

  it("does not wrap switch controls in a second implicit label", () => {
    render(<ThemeAppearanceEditor part="look" controller={controller()} />);

    const switches = screen.getAllByRole("switch");
    expect(switches.length).toBeGreaterThanOrEqual(3);
    for (const control of switches) {
      expect(control.closest("label")).toBeNull();
    }
  });

  it("leaves typography open and keeps theme transfer behind a disclosure", () => {
    // The interface font and its size are among the most-changed settings in
    // the app, so they cost no click. Import and export is rare, and stays
    // collapsed.
    const text = render(<ThemeAppearanceEditor part="text" controller={controller()} />);
    expect(screen.getByText("Typography").closest("details")).toBeNull();
    expect(screen.getByText("Interface font")).toBeVisible();
    text.unmount();
    render(<ThemeAppearanceEditor part="look" controller={controller()} />);
    expect(screen.getByText("Theme file").closest("details")).not.toHaveAttribute("open");
  });

  it("keeps every Appearance and Text section open, the JSON transfer disclosure included", () => {
    for (const [part, names] of BLOCKS_BY_PART) {
      const { unmount } = render(<ThemeAppearanceEditor part={part} controller={controller()} />);
      for (const name of names) {
        expect(screen.getByText(name).closest(".settings-card-section")).toHaveClass(
          "settings-card-section--open",
        );
      }
      unmount();
    }
  });

  it("accessibility switches render as setting rows", () => {
    render(<ThemeAppearanceEditor part="look" controller={controller()} />);

    const settingIds = screen
      .getAllByTestId("setting-row")
      .map((row) => row.getAttribute("data-setting-id"));
    expect(settingIds).toEqual(
      expect.arrayContaining([
        "appearance.accessibility.reduced-motion",
        "appearance.accessibility.increased-contrast",
        "appearance.accessibility.reduced-transparency",
      ]),
    );
    expect(screen.getByRole("group", { name: "Light preset setting" })).toHaveAttribute(
      "data-setting-id",
      "appearance.scheme.light-preset",
    );
  });

  it("names a saved system stack as the default face it now means", () => {
    // Settings saved while the system face was the default hold its stack
    // verbatim. That string means "the default", so the picker names the face
    // those people actually see instead of calling it a custom stack.
    const saved = {
      ...DEFAULT_THEME_SETTINGS,
      typography: {
        ...DEFAULT_THEME_SETTINGS.typography,
        ui: {
          ...DEFAULT_THEME_SETTINGS.typography.ui,
          family: "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
        },
      },
    };
    render(
      <ThemeAppearanceEditor
        part="text"
        controller={{ ...controller(), settings: saved, draft: saved }}
      />,
    );

    expect(screen.getByLabelText("Interface font")).toHaveValue("System interface");
  });

  it("searches friendly font names and keeps raw stacks behind an advanced disclosure", async () => {
    const applyPatch = vi.fn(async () => true);
    render(<ThemeAppearanceEditor part="text" controller={{ ...controller(), applyPatch }} />);

    const user = userEvent.setup();
    const picker = screen.getByRole("combobox", { name: "Interface font" });
    await user.click(picker);
    await user.clear(picker);
    await user.type(picker, "Inter");

    const option = await screen.findByRole("option", { name: /^Inter(?! Variable)/ });
    expect(option).toHaveTextContent("Aa 01");
    await user.click(option);
    expect(applyPatch).toHaveBeenCalledWith({
      typography: {
        ...DEFAULT_THEME_SETTINGS.typography,
        ui: {
          ...DEFAULT_THEME_SETTINGS.typography.ui,
          family: "Inter, system-ui, sans-serif",
        },
      },
    });
    expect(screen.getAllByText("Custom font stack")[0]?.closest("details")).not.toHaveAttribute(
      "open",
    );
    expect(screen.getByRole("textbox", { name: "Interface font custom stack" })).not.toBeVisible();
  });

  it("keeps the font pickers on Text and opens Text from Appearance's Fonts and sizes row", async () => {
    const onOpenText = vi.fn();
    const user = userEvent.setup();
    render(<ThemeAppearanceEditor part="look" controller={controller()} onOpenText={onOpenText} />);

    expect(screen.queryByRole("combobox", { name: "UI font" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Code font" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("spinbutton", { name: "Interface typography font size" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open Text" }));
    expect(onOpenText).toHaveBeenCalledOnce();
  });

  it("offers the Octant appearance pack while that plugin is effective", async () => {
    const user = userEvent.setup();
    render(<ThemeAppearanceEditor part="look" controller={controller()} />);
    const light = screen.getByLabelText("Light preset");
    expect(light).toHaveTextContent("System");
    await user.click(light);
    expect(await screen.findByRole("option", { name: "Brass" })).toBeVisible();
    expect(screen.getByRole("option", { name: "Pride" })).toBeVisible();
    expect(screen.getByRole("option", { name: "Norway" })).toBeVisible();
  });

  it("omits the Octant appearance pack when that plugin is not effective", async () => {
    const user = userEvent.setup();
    render(
      <ThemeAppearanceEditor
        part="look"
        controller={controller()}
        effectivePlugins={new Map([["appearance-pack", false]])}
      />,
    );
    const light = screen.getByLabelText("Light preset");
    expect(light).toHaveTextContent("System");
    await user.click(light);
    expect(screen.queryByRole("option", { name: "Brass" })).not.toBeInTheDocument();
  });
});

describe("themes plugins contribute", () => {
  const harborNight: ThemePreset = {
    id: contributedThemePresetId("20000000-0000-4000-8000-00000000c0de", "harbor-night"),
    displayName: "Harbor night",
    description: "Harbor themes",
    supportedModes: ["dark"],
    tokens: { dark: DEFAULT_DARK_TOKENS },
  };

  it("offers an enabled plugin's theme in the picker for the modes it supports", async () => {
    const user = userEvent.setup();
    render(
      <PluginThemesContext.Provider value={[harborNight]}>
        <ThemeAppearanceEditor part="look" controller={controller()} />
      </PluginThemesContext.Provider>,
    );
    await user.click(screen.getByLabelText("Dark preset"));
    expect(await screen.findByRole("option", { name: "Harbor night" })).toBeVisible();
    await user.keyboard("{Escape}");
    await user.click(screen.getByLabelText("Light preset"));
    expect(screen.queryByRole("option", { name: "Harbor night" })).not.toBeInTheDocument();
  });

  it("shows the default once the plugin whose theme was chosen is switched off", () => {
    const chosen = { ...DEFAULT_THEME_SETTINGS, darkPresetId: harborNight.id };
    const { rerender } = render(
      <PluginThemesContext.Provider value={[harborNight]}>
        <ThemeAppearanceEditor
          part="look"
          controller={{ ...controller(), settings: chosen, draft: chosen }}
        />
      </PluginThemesContext.Provider>,
    );
    expect(screen.getByLabelText("Dark preset")).toHaveTextContent("Harbor night");
    rerender(
      <PluginThemesContext.Provider value={[]}>
        <ThemeAppearanceEditor
          part="look"
          controller={{ ...controller(), settings: chosen, draft: chosen }}
        />
      </PluginThemesContext.Provider>,
    );
    expect(screen.getByLabelText("Dark preset")).toHaveTextContent("System");
  });
});

describe("importing a theme file whose photo is not on this computer", () => {
  const PHOTO = "11111111-1111-4111-8111-111111111111";
  const photoLibrary = (ids: ReadonlyArray<string>) =>
    ({
      list: vi.fn(async () => ids.map((id) => ({ id }))),
      upload: vi.fn(),
      fetch: vi.fn(),
    }) as never;

  it("reads the library, hands its ids to the import and says the background is plain", async () => {
    const { fireEvent, render, screen, waitFor } = await import("@testing-library/react");
    const importJson = vi.fn(() => ({
      status: "imported" as const,
      missing: ["background-photo" as const],
    }));
    render(
      <ThemeAppearanceEditor
        part="look"
        controller={{ ...controller(), importJson }}
        photoLibrary={photoLibrary([])}
      />,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Theme JSON" }), {
      target: { value: "{}" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Import theme JSON" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "The theme's photo is not on this computer, so the background is plain.",
      ),
    );
    expect(importJson).toHaveBeenCalledWith("{}", { photoIds: new Set<string>() });
  });

  it("says under the field why a pasted theme was refused, until the text changes", async () => {
    const { fireEvent, render, screen, waitFor } = await import("@testing-library/react");
    const importJson = vi.fn(() => ({
      status: "refused" as const,
      reason: "This is not valid JSON.",
    }));
    render(
      <ThemeAppearanceEditor
        part="look"
        controller={{ ...controller(), importJson }}
        photoLibrary={photoLibrary([])}
      />,
    );
    const box = screen.getByRole("textbox", { name: "Theme JSON" });
    fireEvent.change(box, { target: { value: "{ not a theme" } });
    fireEvent.click(screen.getByRole("button", { name: "Import theme JSON" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("This is not valid JSON."),
    );
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(box).toHaveAccessibleDescription("This is not valid JSON.");
    fireEvent.change(box, { target: { value: "{}" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(box).not.toHaveAttribute("aria-invalid");
  });

  it("applies only the newest import when an older library read finishes last", async () => {
    const { act, fireEvent, render, screen } = await import("@testing-library/react");
    const importJson = vi.fn(() => ({ status: "imported" as const, missing: [] }));
    const reads: Array<(photos: ReadonlyArray<never>) => void> = [];
    const slow = {
      list: vi.fn(
        () =>
          new Promise<ReadonlyArray<never>>((resolve) => {
            reads.push(resolve);
          }),
      ),
      upload: vi.fn(),
      fetch: vi.fn(),
    } as never;
    render(
      <ThemeAppearanceEditor
        part="look"
        controller={{ ...controller(), importJson }}
        photoLibrary={slow}
      />,
    );
    const box = screen.getByRole("textbox", { name: "Theme JSON" });
    const button = screen.getByRole("button", { name: "Import theme JSON" });
    fireEvent.change(box, { target: { value: '{"older":true}' } });
    fireEvent.click(button);
    fireEvent.change(box, { target: { value: '{"newer":true}' } });
    fireEvent.click(button);
    await act(async () => {
      reads[1]?.([]);
      await Promise.resolve();
    });
    await act(async () => {
      reads[0]?.([]);
      await Promise.resolve();
    });
    expect(importJson).toHaveBeenCalledTimes(1);
    expect(importJson).toHaveBeenCalledWith('{"newer":true}', { photoIds: new Set<string>() });
  });

  it("says nothing when every photo is there, and imports as it is when the library cannot be read", async () => {
    const { fireEvent, render, screen, waitFor } = await import("@testing-library/react");
    const importJson = vi.fn(() => ({ status: "imported" as const, missing: [] }));
    const failing = {
      list: vi.fn(async () => {
        throw new Error("offline");
      }),
      upload: vi.fn(),
      fetch: vi.fn(),
    } as never;
    const { rerender } = render(
      <ThemeAppearanceEditor
        part="look"
        controller={{ ...controller(), importJson }}
        photoLibrary={photoLibrary([PHOTO])}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Import theme JSON" }));
    await waitFor(() => expect(importJson).toHaveBeenCalledTimes(1));
    expect(importJson).toHaveBeenLastCalledWith("", { photoIds: new Set([PHOTO]) });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    rerender(
      <ThemeAppearanceEditor
        part="look"
        controller={{ ...controller(), importJson }}
        photoLibrary={failing}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Import theme JSON" }));
    await waitFor(() => expect(importJson).toHaveBeenCalledTimes(2));
    expect(importJson).toHaveBeenLastCalledWith("", undefined);
  });
});

describe("handing the theme to a project outside Octant", () => {
  it("fills the transfer box with design tokens and names the overrides it left out", async () => {
    const { fireEvent, render, screen } = await import("@testing-library/react");
    const exportTokens = vi.fn(() => ({
      format: "css" as const,
      fileName: "octant-theme-tokens.css",
      mediaType: "text/css",
      content: ":root { --octant-workspace: #1e1e1e; }",
      droppedOverrides: [{ role: "not-a-role", reason: "unknown-role" as const }],
    }));
    render(
      <ThemeAppearanceEditor part="look" controller={{ ...controller(), exportTokens } as never} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Export design tokens (CSS)" }));

    expect(exportTokens).toHaveBeenCalledWith("css", []);
    expect(screen.getByRole("textbox", { name: "Theme JSON" })).toHaveValue(
      ":root { --octant-workspace: #1e1e1e; }",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("not-a-role");
  });

  it("tunes built-in preset contrast from 0 to 100 and disables the slider under Increased contrast", async () => {
    const { fireEvent, render, screen } = await import("@testing-library/react");
    const applyPatch = vi.fn(async () => true);
    const { rerender } = render(
      <ThemeAppearanceEditor part="look" controller={{ ...controller(), applyPatch }} />,
    );
    const slider = screen.getByRole("slider", { name: "Preset contrast" });
    expect(slider).toHaveValue("50");
    expect(slider).toBeEnabled();

    fireEvent.change(slider, { target: { value: "75" } });
    expect(applyPatch).toHaveBeenLastCalledWith({ presetContrast: 75 });

    const highContrast = { ...DEFAULT_THEME_SETTINGS, increasedContrast: true };
    rerender(
      <ThemeAppearanceEditor
        part="look"
        controller={{ ...controller(), applyPatch, settings: highContrast, draft: highContrast }}
      />,
    );
    expect(screen.getByRole("slider", { name: "Preset contrast" })).toBeDisabled();
  });

  it("ships readable default dark Custom seeds across Soft, Standard, and Firm contrast", async () => {
    const { fireEvent, render, screen } = await import("@testing-library/react");
    const applyPatch = vi.fn(async () => true);
    const settings: ThemeSettings = {
      ...DEFAULT_THEME_SETTINGS,
      darkPresetId: decodeThemePresetId(CUSTOM_THEME_PRESET_ID),
    };
    render(
      <ThemeAppearanceEditor
        part="look"
        controller={{ ...controller(), applyPatch, settings, draft: settings }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Firm" }));
    expect(applyPatch).toHaveBeenCalledWith({
      customThemeDark: expect.objectContaining({
        accent: "#58a6ff",
        contrast: "firm",
      }),
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("strips photo and preset identifiers when switching Start-screen backdrop to Plain", async () => {
    const user = userEvent.setup();
    const applyPatch = vi.fn(async (_patch: Partial<ThemeSettings>) => true);
    const photoBackground = decodeAppBackground({
      kind: "photo",
      backgroundId: "00000000-0000-4000-8000-000000000401",
      scope: "everywhere",
      coversSidebar: true,
    });
    const builtinBackground = decodeAppBackground({
      kind: "builtin",
      presetId: "soft-glow",
      scope: "welcome",
    });
    const picturePixelsBackground = decodeAppBackground({
      kind: "pixels",
      scene: "picture",
      backgroundId: "00000000-0000-4000-8000-000000000402",
      scope: "welcome",
    });

    const { rerender } = render(
      <ThemeAppearanceEditor
        part="look"
        controller={{
          ...controller(),
          applyPatch,
          settings: { ...DEFAULT_THEME_SETTINGS, appBackground: photoBackground },
          draft: { ...DEFAULT_THEME_SETTINGS, appBackground: photoBackground },
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Plain" }));
    const fromPhoto = applyPatch.mock.lastCall?.[0]?.appBackground;
    expect(fromPhoto).toBeDefined();
    expect(decodeAppBackground(fromPhoto)).toMatchObject({
      kind: "none",
      scope: "everywhere",
      coversSidebar: true,
    });
    expect(fromPhoto).not.toHaveProperty("backgroundId");

    rerender(
      <ThemeAppearanceEditor
        part="look"
        controller={{
          ...controller(),
          applyPatch,
          settings: { ...DEFAULT_THEME_SETTINGS, appBackground: builtinBackground },
          draft: { ...DEFAULT_THEME_SETTINGS, appBackground: builtinBackground },
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Plain" }));
    const fromBuiltin = applyPatch.mock.lastCall?.[0]?.appBackground;
    expect(fromBuiltin).toBeDefined();
    expect(decodeAppBackground(fromBuiltin)).toMatchObject({
      kind: "none",
      scope: "welcome",
    });
    expect(fromBuiltin).not.toHaveProperty("presetId");

    rerender(
      <ThemeAppearanceEditor
        part="look"
        controller={{
          ...controller(),
          applyPatch,
          settings: { ...DEFAULT_THEME_SETTINGS, appBackground: picturePixelsBackground },
          draft: { ...DEFAULT_THEME_SETTINGS, appBackground: picturePixelsBackground },
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Plain" }));
    const fromPixels = applyPatch.mock.lastCall?.[0]?.appBackground;
    expect(fromPixels).toBeDefined();
    expect(decodeAppBackground(fromPixels)).toMatchObject({
      kind: "none",
      scope: "welcome",
    });
    expect(fromPixels).not.toHaveProperty("backgroundId");
  });

  describe("Start-screen backdrop", () => {
    const PHOTO_ID = "00000000-0000-4000-8000-000000000401";
    const DEFAULT_BACKDROP = DEFAULT_THEME_SETTINGS.appBackground;

    /** The editor over a theme it can really change, as the window holds it. */
    function openBackdrop(
      background: Parameters<typeof decodeAppBackground>[0],
      library: Partial<BackgroundImageLibrary> = {},
    ) {
      const saved: Array<ThemeSettings["appBackground"]> = [];
      const photoLibrary: BackgroundImageLibrary = {
        list: vi.fn(async () => [
          {
            id: decodeSidebarBackgroundId(PHOTO_ID),
            displayName: "harbour.png",
            mediaType: "image/png" as const,
            byteLength: 4 as SidebarBackgroundMetadata["byteLength"],
            width: 2 as SidebarBackgroundMetadata["width"],
            height: 2 as SidebarBackgroundMetadata["height"],
            uploadedAt: "2026-09-06T10:00:00.000Z" as SidebarBackgroundMetadata["uploadedAt"],
          },
        ]),
        upload: vi.fn(),
        fetch: vi.fn(),
        ...library,
      };
      function Editor() {
        const [draft, setDraft] = useState<ThemeSettings>({
          ...DEFAULT_THEME_SETTINGS,
          appBackground: decodeAppBackground(background),
        });
        const save = (next: ThemeSettings) => {
          // The host and its journal hand back what the contract reads, so a
          // choice the contract would drop is lost here as it is after a restart.
          const stored = decodeThemeSettings(JSON.parse(JSON.stringify(next)));
          saved.push(stored.appBackground);
          setDraft(stored);
        };
        return (
          <ThemeAppearanceEditor
            controller={{
              ...controller(),
              settings: draft,
              draft,
              applyPatch: async (patch) => {
                save({ ...draft, ...patch });
                return true;
              },
              reset: () => save(DEFAULT_THEME_SETTINGS),
            }}
            part="look"
            photoLibrary={photoLibrary}
          />
        );
      }
      const { unmount } = render(<Editor />);
      const row = within(screen.getByRole("group", { name: "Start-screen backdrop" }));
      return {
        leave: unmount,
        saved,
        photoLibrary,
        plain: () => row.getByRole("button", { name: "Plain" }),
        backdrop: () => row.getByRole("button", { name: "Backdrop" }),
      };
    }

    it.each([
      [
        "a photo",
        {
          kind: "photo",
          backgroundId: PHOTO_ID,
          effect: "dither",
          effectCell: 6,
          effectTones: 5,
          photoOpacity: 71,
          motion: "wave",
          scope: "everywhere",
          coversSidebar: true,
        },
      ],
      [
        "an ASCII field",
        {
          kind: "characters",
          characterSet: "01",
          characterDensity: 80,
          characterSpeed: 10,
          characterPattern: "rings",
          scope: "everywhere",
        },
      ],
      ["a built-in picture", { kind: "builtin", presetId: "soft-glow", photoOpacity: 30 }],
      [
        "a pixel ground that prints a photo",
        { kind: "pixels", scene: "picture", backgroundId: PHOTO_ID, effectTones: 6 },
      ],
      ["a flowing color field", { kind: "flowing", motion: "still" }],
    ])("brings %s back with its tuning after Plain", async (_name, background) => {
      const user = userEvent.setup();
      const view = openBackdrop(background);

      await user.click(view.plain());
      expect(view.saved.at(-1)).toMatchObject({ kind: "none" });
      expect(view.plain()).toHaveAttribute("aria-pressed", "true");

      await user.click(view.backdrop());
      await waitFor(() => expect(view.backdrop()).toHaveAttribute("aria-pressed", "true"));
      expect(view.saved).toHaveLength(2);
      expect(view.saved.at(-1)).toEqual(decodeAppBackground(background));
    });

    it("shows the default backdrop when the remembered photo has left the library", async () => {
      const user = userEvent.setup();
      const view = openBackdrop(
        { kind: "photo", backgroundId: PHOTO_ID, scope: "everywhere", photoOpacity: 71 },
        { list: vi.fn(async () => []) },
      );

      await user.click(view.plain());
      await user.click(view.backdrop());

      await waitFor(() =>
        expect(view.saved.at(-1)).toEqual({ ...DEFAULT_BACKDROP, scope: "everywhere" }),
      );
    });

    it("keeps the remembered photo when the library cannot be read", async () => {
      const user = userEvent.setup();
      const view = openBackdrop(
        { kind: "photo", backgroundId: PHOTO_ID },
        { list: vi.fn(async () => Promise.reject(new Error("offline"))) },
      );

      await user.click(view.plain());
      await user.click(view.backdrop());

      await waitFor(() =>
        expect(view.saved.at(-1)).toMatchObject({ kind: "photo", backgroundId: PHOTO_ID }),
      );
    });

    it("shows the default backdrop when a plain page remembers no background", async () => {
      const user = userEvent.setup();
      const view = openBackdrop({ kind: "none", scope: "everywhere" });

      await user.click(view.backdrop());

      expect(view.saved).toEqual([{ ...DEFAULT_BACKDROP, scope: "everywhere" }]);
      expect(view.photoLibrary.list).not.toHaveBeenCalled();
    });

    it("lets a later choice stand over a photo the library answers for afterwards", async () => {
      const user = userEvent.setup();
      let answer: (photos: ReadonlyArray<SidebarBackgroundMetadata>) => void = () => undefined;
      const view = openBackdrop(
        { kind: "photo", backgroundId: PHOTO_ID },
        {
          list: () =>
            new Promise((resolve) => {
              answer = resolve;
            }),
        },
      );

      await user.click(view.plain());
      await user.click(view.backdrop());
      await user.click(screen.getByRole("button", { name: "Reset theme" }));
      await user.click(
        within(screen.getByRole("dialog", { name: "Reset theme?" })).getByRole("button", {
          name: "Reset theme",
        }),
      );
      await act(async () => answer([]));

      expect(view.saved).toHaveLength(2);
      expect(view.saved.at(-1)).toEqual(DEFAULT_BACKDROP);
    });

    it("changes nothing when the library answers after the page was left", async () => {
      const user = userEvent.setup();
      let answer: (photos: ReadonlyArray<SidebarBackgroundMetadata>) => void = () => undefined;
      const view = openBackdrop(
        { kind: "photo", backgroundId: PHOTO_ID },
        {
          list: () =>
            new Promise((resolve) => {
              answer = resolve;
            }),
        },
      );

      await user.click(view.plain());
      await user.click(view.backdrop());
      view.leave();
      await act(async () => answer([]));

      expect(view.saved).toHaveLength(1);
      expect(view.saved.at(-1)).toMatchObject({ kind: "none" });
    });
  });
});
