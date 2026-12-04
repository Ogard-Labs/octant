// @vitest-environment jsdom
import { contrastRatio } from "@octant/theme";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { colorsForScheme } from "../../design-system/tokens";

vi.mock("./ChipStrip", () => ({
  ChipStrip: (props: { readonly children: ReactNode }) =>
    createElement("div", null, props.children),
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

it("draws the count on a selected chip at 4.5:1 on the chip's fill in light and dark", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { FilterChips } = await import("./FilterChips");
  for (const scheme of ["light", "dark"] as const) {
    const colors = colorsForScheme(scheme);
    const host = document.createElement("div");
    document.body.append(host);
    const hostRoot = createRoot(host);
    await act(async () =>
      hostRoot.render(
        createElement(ThemeProvider, {
          preference: scheme,
          children: createElement(FilterChips, {
            options: [{ id: "all", label: "All", count: 12 }],
            selected: "all",
            onSelect: () => undefined,
            testID: "chips",
          }),
        }),
      ),
    );
    const count = [...host.querySelectorAll("div")].find((el) => el.textContent === "12");
    const ink = count ? getComputedStyle(count).color : "";
    const rgb = /(\d+), (\d+), (\d+)/.exec(ink);
    const hex = rgb
      ? `#${[1, 2, 3].map((i) => Number(rgb[i]).toString(16).padStart(2, "0")).join("")}`
      : "";
    expect(contrastRatio(hex, colors.controlPressed), `${scheme} ${hex}`).toBeGreaterThanOrEqual(
      4.5,
    );
    act(() => hostRoot.unmount());
    host.remove();
  }
});
