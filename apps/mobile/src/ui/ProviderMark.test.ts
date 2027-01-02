import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { PROVIDER_GLYPH_COLOR_FALLBACKS } from "@octant/theme";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ThemeProvider, useTheme } from "../../design-system/theme";
import { ProviderMark } from "./ProviderMark";

vi.mock("react-native", async () => ({
  ...(await vi.importActual<object>("react-native-web")),
  Image: (props: { readonly tintColor: string }) => `${props.tintColor} `,
}));
vi.mock("../../design-system", () => import("../../design-system/theme"));

const KINDS = readdirSync(resolve("assets/providers")).map((file) => file.replace(/\.png$/, ""));

/** What every bundled logo is drawn in, and the ink of the words beside it. */
function drawnIn(look: Partial<ComponentProps<typeof ThemeProvider>>) {
  const Ink = () => useTheme().colors.textSecondary;
  const [ink = "", ...tints] = renderToStaticMarkup(
    createElement(
      ThemeProvider,
      { preference: "dark", ...look, children: undefined },
      createElement(Ink),
      " ",
      ...KINDS.map((driverKind) => createElement(ProviderMark, { driverKind, size: 18 })),
    ),
  )
    .trim()
    .split(" ");
  return { ink, logos: Object.fromEntries(KINDS.map((kind, at) => [kind, tints[at]])) };
}

describe("a provider's logo on the phone", () => {
  it.each(["light", "dark"] as const)(
    "has its owner's colour in %s, and the ink where that is black or white",
    (preference) => {
      const { ink, logos } = drawnIn({ preference });
      expect(logos).toEqual(
        Object.fromEntries(
          KINDS.map((kind) => [kind, PROVIDER_GLYPH_COLOR_FALLBACKS[kind] ?? ink]),
        ),
      );
      expect(logos).toMatchObject({ claude: "#d97757", copilot: "#8957e5", codex: ink });
    },
  );

  it.each([
    ["Mono", { accentStyle: "mono" }],
    ["Increase Contrast", { increasedContrastOverride: true }],
  ] as const)("is in the ink of the words beside it with %s", (_, look) => {
    const { ink, logos } = drawnIn(look);
    expect(new Set(Object.values(logos))).toEqual(new Set([ink]));
  });
});
