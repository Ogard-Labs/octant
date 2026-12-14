import { DEFAULT_THEME_SETTINGS, type ThemeSettings } from "@octant/contracts/theme";
import { GEIST_UI_FAMILY } from "@octant/theme";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { FirstRunAppearance } from "./FirstRunAppearance";

describe("First-run appearance", () => {
  it("opens only on request and routes to import without saving any preferences", async () => {
    const user = userEvent.setup();
    const applyPatch = vi.fn(async () => true);
    const onImport = vi.fn();
    const track = vi.fn();
    render(
      <FirstRunAppearance
        theme={{ draft: DEFAULT_THEME_SETTINGS, applyPatch, error: undefined }}
        onImport={onImport}
        track={track}
      />,
    );

    const summary = screen.getByText("Personalize Octant");
    expect(summary.closest("details")).not.toHaveAttribute("open");
    await user.click(summary);
    expect(screen.getByRole("group", { name: "Appearance preview" })).toBeVisible();
    expect(screen.getByRole("radio", { name: "System" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Comfortable" })).toBeChecked();
    await user.click(screen.getByRole("spinbutton", { name: "Font size" }));
    await user.click(screen.getByRole("button", { name: "Import appearance…" }));
    expect(onImport).toHaveBeenCalledOnce();
    expect(applyPatch).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
  });

  it("tracks every appearance change and preserves other typography when editing the UI font", async () => {
    const user = userEvent.setup();
    const typography = {
      ui: { ...DEFAULT_THEME_SETTINGS.typography.ui, weight: 500 },
      editor: { ...DEFAULT_THEME_SETTINGS.typography.editor, ligatures: false },
      terminal: { ...DEFAULT_THEME_SETTINGS.typography.terminal, size: 18 },
    };
    const save = vi.fn(async (_patch: Partial<ThemeSettings>) => true);
    const track = vi.fn();
    function Setup() {
      const [draft, setDraft] = useState<ThemeSettings>({ ...DEFAULT_THEME_SETTINGS, typography });
      return (
        <FirstRunAppearance
          theme={{
            draft,
            error: undefined,
            applyPatch: (patch) => {
              setDraft((current) => ({ ...current, ...patch }));
              return save(patch);
            },
          }}
          onImport={vi.fn()}
          track={track}
        />
      );
    }
    render(<Setup />);
    await user.click(screen.getByText("Personalize Octant"));
    for (const name of ["Light", "Dark", "System", "Compact", "Spacious", "Comfortable"]) {
      const choice = screen.getByRole("radio", { name });
      await user.click(choice);
      expect(choice).toBeChecked();
    }
    await user.click(screen.getByRole("combobox", { name: "UI font" }));
    await user.click(await screen.findByRole("option", { name: /^Geist/ }));
    const size = screen.getByRole("spinbutton", { name: "Font size" });
    await user.clear(size);
    await user.type(size, "16");
    await user.tab();
    const ui = { ...typography.ui, family: GEIST_UI_FAMILY };
    expect(save.mock.calls).toEqual([
      [{ mode: "light" }],
      [{ mode: "dark" }],
      [{ mode: "system" }],
      [{ density: "compact" }],
      [{ density: "spacious" }],
      [{ density: "comfortable" }],
      [{ typography: { ...typography, ui } }],
      [{ typography: { ...typography, ui: { ...ui, size: 16 } } }],
    ]);
    expect(track).toHaveBeenCalledTimes(save.mock.calls.length);
    for (const [index, result] of save.mock.results.entries()) {
      expect(track.mock.calls[index]?.[0]).toBe(result.value);
    }
  });

  it("shows the host failure instead of offering to overwrite an unknown theme", async () => {
    const user = userEvent.setup();
    render(
      <FirstRunAppearance
        theme={{ draft: undefined, applyPatch: vi.fn(), error: "Appearance is unavailable." }}
        onImport={vi.fn()}
        track={vi.fn()}
      />,
    );
    await user.click(screen.getByText("Personalize Octant"));
    expect(screen.getByRole("alert")).toHaveTextContent("Appearance is unavailable.");
    expect(screen.queryByRole("radio")).toBeNull();
  });
});
