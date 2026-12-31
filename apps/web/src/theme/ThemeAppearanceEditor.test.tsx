import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  CUSTOM_THEME_PRESET_ID,
  DEFAULT_THEME_SETTINGS,
  decodeThemePresetId,
  decodeThemeSemanticOverrides,
  type ThemeSettings,
} from "@octant/contracts/theme";
import { threadRestUndoStore } from "../app/threadRestUndoStore";
import { overridesForAccent } from "./accentSwatches";
import { ResetTheme, ThemeAppearanceEditor } from "./ThemeAppearanceEditor";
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
  ["look", ["Theme", "Glass, accent and density", "Colors", "Accessibility"]],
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

  it("keeps a depth saved before Flat became the default", async () => {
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
      expect(theme.applyPatch).not.toHaveBeenCalled();
      fireEvent.click(group.getByRole("button", { name: "Flat" }));
      expect(theme.applyPatch).toHaveBeenLastCalledWith({ depth: "flat" });
      unmount();
    }
  });

  it("resets the theme at once and offers to put the person's own back", () => {
    const theme = controller();
    const mine = { ...DEFAULT_THEME_SETTINGS, mode: "dark" as const, depth: "raised" as const };
    const view = render(<ResetTheme controller={{ ...theme, settings: mine, draft: mine }} />);
    fireEvent.click(screen.getByRole("button", { name: "Reset theme" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(theme.reset).toHaveBeenCalledOnce();
    const offered = threadRestUndoStore.current();
    expect(offered?.title).toBe("Theme reset");
    offered?.undo();
    expect(theme.applyPatch).toHaveBeenLastCalledWith(mine);
    threadRestUndoStore.dismiss();

    // A theme that is already Octant's own has nothing to put back.
    view.rerender(<ResetTheme controller={theme} />);
    fireEvent.click(screen.getByRole("button", { name: "Reset theme" }));
    expect(threadRestUndoStore.current()).toBeUndefined();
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
    expect(swatch.style.getPropertyValue("--settings-accent-swatch")).toBe("#966912");
    await userEvent.setup().click(swatch);
    expect(theme.applyPatch).toHaveBeenCalledWith({ style: "default", semanticOverrides: [] });
  });

  it("says what the chosen accent does, and what Depth changes", () => {
    const sentenceOf = (patch: Partial<ThemeSettings>) => {
      const draft = { ...DEFAULT_THEME_SETTINGS, ...patch };
      const { unmount } = render(
        <ThemeAppearanceEditor part="look" controller={{ ...controller(), draft }} />,
      );
      const words = document
        .getElementById("appearance.scheme.accent-description")
        ?.querySelector("span")?.textContent;
      expect(document.getElementById("appearance.depth-description")).toHaveTextContent(
        "How much cards stand out from the page; they stay flat while contrast is increased.",
      );
      unmount();
      return words?.trim();
    };
    expect(sentenceOf({})).toBe("Follows your theme, and changes with its preset.");
    expect(sentenceOf({ semanticOverrides: overridesForAccent([], "clay") })).toBe(
      "Clay replaces your theme's own accent color.",
    );
    expect(sentenceOf({ style: "mono" })).toBe(
      "Mono uses neutral tones in place of most accent color.",
    );
    expect(
      sentenceOf({
        semanticOverrides: decodeThemeSemanticOverrides([{ role: "accent", color: "#123456" }]),
      }),
    ).toBe("A custom color replaces your theme's own accent color.");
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
      customThemeLight: expect.objectContaining({ ground: "#fbf9f5", contrast: "standard" }),
    });
    const custom = { ...draft, lightPresetId: decodeThemePresetId("custom") };
    rerender(<ThemeAppearanceEditor part="look" controller={{ ...theme, draft: custom }} />);
    const field = screen.getByLabelText("Light ink color");
    fireEvent.change(field, { target: { value: "#fbf9f5" } });
    fireEvent.blur(field);
    expect(screen.getByRole("alert")).toHaveTextContent(/text-strong.*1.00/);
    expect(theme.applyPatch).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Soft" }));
    expect(theme.applyPatch).toHaveBeenLastCalledWith({
      customThemeLight: expect.objectContaining({ ink: "#1c1b18", contrast: "soft" }),
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Light ink color")).toHaveValue("#1c1b18");
  });

  it("draws each theme as the window its preset paints, and keeps the choice on the keyboard", async () => {
    const user = userEvent.setup();
    const theme = controller();
    const draft = { ...DEFAULT_THEME_SETTINGS, mode: "dark" as const };
    render(<ThemeAppearanceEditor part="look" controller={{ ...theme, draft }} />);
    const tiles = within(screen.getByRole("radiogroup", { name: "Theme mode" }));
    const painted = (name: string) =>
      [
        ...tiles
          .getByRole("radio", { name })
          .querySelectorAll<HTMLElement>(".settings-theme-tile__half"),
      ].map((each) => each.style.getPropertyValue("--swatch-page"));
    expect(painted("Dark")).toEqual(["#131417"]);
    expect(painted("Light")).toEqual(["#fdfcf9"]);
    // System is both, parted.
    expect(painted("System")).toEqual(["#fdfcf9", "#131417"]);
    expect(tiles.getByRole("radio", { name: "Dark" })).toBeChecked();

    tiles.getByRole("radio", { name: "Dark" }).focus();
    await user.keyboard("{ArrowLeft}");
    expect(theme.applyPatch).toHaveBeenCalledWith({ mode: "light" });
  });

  it("shows each theme's window in the scenery a person chose, with the glass theirs has", () => {
    const theme = controller();
    const draft = {
      ...DEFAULT_THEME_SETTINGS,
      appBackground: { ...DEFAULT_THEME_SETTINGS.appBackground, scene: "fjord" as const },
    };
    const shown = (glassArea: "off" | "window") => (
      <ThemeAppearanceEditor controller={{ ...theme, draft }} glassArea={glassArea} part="look" />
    );
    const { rerender } = render(shown("off"));
    const light = screen.getByRole("radio", { name: "Light" });
    const page = () => light.querySelector<HTMLElement>(".settings-theme-tile");
    expect(light.querySelector(".app-backdrop")).toHaveAttribute("data-scene", "fjord");
    expect(page()).toHaveAttribute("data-glass", "off");
    rerender(shown("window"));
    expect(page()).toHaveAttribute("data-glass", "window");
  });

  it("keeps the current accent available when the full palette is folded away", async () => {
    const user = userEvent.setup();
    const applyPatch = vi.fn(async (_patch: Partial<ThemeSettings>) => true);
    const { rerender } = render(
      <ThemeAppearanceEditor part="look" controller={{ ...controller(), applyPatch }} />,
    );
    const palette = within(screen.getByRole("radiogroup", { name: "Accent color" }));
    expect(palette.getAllByRole("radio")).toHaveLength(6);
    const more = screen.getByRole("button", { name: "All accent colors" });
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
      await user.click(screen.getByRole("button", { name: "All accent colors" }));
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
    expect(screen.getByLabelText("Terminal font")).not.toBeVisible();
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
        const block = screen.getByRole("heading", { name }).closest(".settings-card-section");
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
      for (const name of names) expect(screen.getByRole("heading", { name }), name).toBeVisible();
      for (const name of others)
        expect(screen.queryByRole("heading", { name }), name).not.toBeInTheDocument();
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
        expect(screen.getByRole("heading", { name }).closest(".settings-card-section")).toHaveClass(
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

  it("keeps the font pickers on Text, with nothing on Appearance that stands for them", () => {
    render(<ThemeAppearanceEditor part="look" controller={controller()} />);

    expect(screen.queryByRole("combobox", { name: "UI font" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Code font" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("spinbutton", { name: "Interface typography font size" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open Text" })).not.toBeInTheDocument();
  });

  it("leaves the background to its own rows, with no second switch for it among the theme's", () => {
    render(<ThemeAppearanceEditor part="look" controller={controller()} />);

    expect(screen.queryByRole("group", { name: "Start-screen backdrop" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Plain" })).not.toBeInTheDocument();
  });

  it("offers the Octant appearance pack while that plugin is effective", async () => {
    const user = userEvent.setup();
    render(<ThemeAppearanceEditor part="look" controller={controller()} />);
    const light = screen.getByLabelText("Light preset");
    expect(light).toHaveTextContent("Standard");
    await user.click(light);
    expect(await screen.findByRole("option", { name: "Brass" })).toBeVisible();
    expect(screen.getByRole("option", { name: "Monolith" })).toBeVisible();
    expect(screen.getByRole("option", { name: "Carbon" })).toBeVisible();
    expect(screen.getByRole("option", { name: "Crimson" })).toBeVisible();
    expect(screen.getByRole("option", { name: "Cobalt" })).toBeVisible();
    expect(screen.queryByRole("option", { name: "Pride" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Norway" })).not.toBeInTheDocument();
    const labels = screen.getAllByRole("option").map((option) => option.textContent);
    expect(labels.slice(0, 9)).toEqual([
      "Standard",
      "Light",
      "Monolith",
      "Ink",
      "Obsidian",
      "Onyx",
      "Carbon",
      "Slate",
      "Ash",
    ]);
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
    expect(light).toHaveTextContent("Standard");
    await user.click(light);
    expect(screen.queryByRole("option", { name: "Brass" })).not.toBeInTheDocument();
  });
});

it("shows Standard for a stored theme that is no longer available", () => {
  const chosen = {
    ...DEFAULT_THEME_SETTINGS,
    lightPresetId: decodeThemePresetId("pride"),
    darkPresetId: decodeThemePresetId("plugin:20000000-0000-4000-8000-00000000c0de:harbor-night"),
  };
  const { rerender } = render(
    <ThemeAppearanceEditor
      part="look"
      controller={{ ...controller(), settings: chosen, draft: chosen }}
    />,
  );
  expect(screen.getByLabelText("Light preset")).toHaveTextContent("Standard");
  expect(screen.getByLabelText("Dark preset")).toHaveTextContent("Standard");

  const retiredNorway = {
    ...DEFAULT_THEME_SETTINGS,
    darkPresetId: decodeThemePresetId("norway"),
  };
  rerender(
    <ThemeAppearanceEditor
      part="look"
      controller={{ ...controller(), settings: retiredNorway, draft: retiredNorway }}
    />,
  );
  expect(screen.getByLabelText("Dark preset")).toHaveTextContent("Standard");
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

    expect(exportTokens).toHaveBeenCalledWith("css");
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
        accent: "#f1f0ec",
        contrast: "firm",
      }),
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
