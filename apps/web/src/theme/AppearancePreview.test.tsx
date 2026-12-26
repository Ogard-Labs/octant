import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { AppearancePreview } from "./AppearancePreview";
import { glassCoat, glassGround } from "./ThemeSettingsProvider";

describe("AppearancePreview", () => {
  it("draws the window as the saved choices leave it, without painting the window itself", async () => {
    const user = userEvent.setup();
    const draft = { ...DEFAULT_THEME_SETTINGS, mode: "light" as const, glassTint: 83 };
    const rootPaint = document.documentElement.style.cssText;
    const { rerender } = render(<AppearancePreview draft={draft} mode="light" />);
    const preview = within(screen.getByRole("group", { name: "Appearance preview" }));
    const sample = preview.getByRole("group", { name: "Sample workspace" });
    const expand = preview.getByRole("button", { name: "Full preview" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    await user.click(expand);
    expect(expand).toHaveAttribute("aria-expanded", "true");
    // The window's two grounds, as each scheme paints them, and flat as the
    // window is by default.
    const grounds = () =>
      ["workspace-base", "workspace", "sidebar"].map((role) =>
        sample.style.getPropertyValue(`--octant-${role}`),
      );
    expect(grounds()).toEqual(["#ffffff", "#ffffff", "#f0f1f4"]);
    expect(sample).toHaveAttribute("data-octant-depth", "flat");
    expect(sample).toHaveAttribute("data-glass", "off");
    expect(sample.style.colorScheme).toBe("light");
    await user.click(preview.getByRole("button", { name: "Thread" }));
    for (const text of ["Environment", "Files", "Run device tests?"]) {
      expect(preview.getByText(text)).toBeVisible();
    }
    // The composer is drawn as it stands: the field, then its strip's own parts
    // in the strip's order.
    const strip = () => {
      const groups = preview.getByText("Ask first").closest("div")?.parentElement?.children ?? [];
      return [...groups]
        .flatMap((group) => [...group.children])
        .map((part) => part.getAttribute("aria-label") ?? part.lastElementChild?.textContent);
    };
    expect(preview.getByText("Reply…")).toBeVisible();
    expect(strip()).toEqual(["main", "Claude Opus", "High", "Ask first", "Context 32%"]);
    await user.click(preview.getByRole("button", { name: "Start screen" }));
    expect(preview.getByText("Ask anything…")).toBeVisible();
    expect(strip()).toEqual(["Octant", "main", "Claude Opus", "High", "Ask first"]);
    await user.click(preview.getByRole("button", { name: "Thread" }));
    // It follows the page's own choices, so it has no scheme, glass or tint of
    // its own to answer to.
    for (const name of ["Light", "Dark", "Glass", "Opaque"]) {
      expect(preview.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(preview.queryByRole("slider")).not.toBeInTheDocument();
    rerender(<AppearancePreview draft={{ ...draft, mode: "dark" }} glass="window" mode="dark" />);
    expect(grounds()).toEqual(["#141519", "#141519", "#0e0f12"]);
    expect(sample).toHaveAttribute("data-glass", "window");
    expect(sample.style.colorScheme).toBe("dark");
    // One density for both grounds, the same the window is painted at.
    expect(sample.style.getPropertyValue("--preview-ground")).toBe(
      `${glassGround("dark", glassCoat("dark", 83).subtle)}%`,
    );
    await user.click(preview.getByRole("button", { name: "Compact preview" }));
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(document.documentElement.style.cssText).toBe(rootPaint);
  });

  it("draws the depth the person chose", () => {
    for (const depth of ["flat", "subtle", "raised"] as const) {
      const { unmount } = render(
        <AppearancePreview draft={{ ...DEFAULT_THEME_SETTINGS, depth }} mode="light" />,
      );
      expect(screen.getByRole("group", { name: "Sample workspace" })).toHaveAttribute(
        "data-octant-depth",
        depth,
      );
      unmount();
    }
  });

  it("keeps the preview opaque when transparency is reduced or contrast is raised", () => {
    for (const kept of [{ reducedTransparency: true }, { increasedContrast: true }]) {
      const { unmount } = render(
        <AppearancePreview
          draft={{ ...DEFAULT_THEME_SETTINGS, ...kept }}
          glass="window"
          mode="light"
        />,
      );
      expect(screen.getByRole("group", { name: "Sample workspace" })).toHaveAttribute(
        "data-glass",
        "off",
      );
      unmount();
    }
  });

  it("opens the preview on the start screen when that is where the background shows", async () => {
    const user = userEvent.setup();
    render(
      <AppearancePreview
        draft={{
          ...DEFAULT_THEME_SETTINGS,
          appBackground: { ...DEFAULT_THEME_SETTINGS.appBackground, scope: "welcome" },
        }}
        mode="light"
      />,
    );
    const sample = screen.getByRole("group", { name: "Sample workspace" });
    const screens = within(screen.getByRole("group", { name: "Preview screen" }));
    expect(screens.getByRole("button", { name: "Start screen" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(sample.querySelector(".app-backdrop")).not.toBeNull();
    // A thread has no ground behind it with this choice, and the preview says so.
    await user.click(screens.getByRole("button", { name: "Thread" }));
    expect(sample.querySelector(".app-backdrop")).toBeNull();
  });
});
