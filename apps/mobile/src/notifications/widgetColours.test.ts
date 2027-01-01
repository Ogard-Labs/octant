import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { darkColors, lightColors, type ThemeColors } from "../../design-system/tokens";

const source = (path: string) =>
  readFileSync(new URL(`../../modules/octant-push/${path}`, import.meta.url), "utf8");

/** What each state is drawn in inside the app, which is not there to ask on a Home Screen. */
const states = (colors: ThemeColors) => ({
  waiting: colors.warning,
  failed: colors.danger,
  working: colors.progress,
  done: colors.success,
});

it("draws the iPhone widgets' states in the app's own inks, light and dark", () => {
  const files = ["OctantStatusWidget.swift", "OctantUsageWidget.swift"].map((name) =>
    source(`status-widget/${name}`),
  );
  const inks = [
    ...(files[0] ?? "").matchAll(
      /static let (\w+) = ink\(light: 0x([0-9A-F]{6}), dark: 0x([0-9A-F]{6})\)/g,
    ),
  ].map(([, name, ...hexes]) => [name, hexes.map((hex) => `#${hex.toLowerCase()}`)]);
  const dark = states(darkColors);
  expect(Object.fromEntries(inks)).toEqual(
    Object.fromEntries(
      Object.entries(states(lightColors)).map(([name, light]) => [
        name,
        [light, dark[name as keyof typeof dark]],
      ]),
    ),
  );
  // The system's own hues are brighter, and its orange is another colour than the app's.
  for (const file of files) expect(file).not.toMatch(/\.(orange|red|yellow|green|blue)\b/);
});

it.each([
  ["values", lightColors],
  ["values-night", darkColors],
] as const)("draws the Android widgets in the app's own colours in %s", (folder, colors) => {
  const named = source(`android/src/main/res/${folder}/octant_status_widget.xml`).matchAll(
    /<color name="octant_widget_(\w+)">(#[0-9A-F]{6})<\/color>/g,
  );
  const { done, failed, waiting, working } = states(colors);
  expect(
    Object.fromEntries([...named].map(([, name, hex = ""]) => [name, hex.toLowerCase()])),
  ).toEqual({
    surface: colors.surfaceElevatedSolid,
    ink: colors.textStrong,
    secondary: colors.textSecondary,
    working,
    attention: waiting,
    failed,
    done,
  });
});
