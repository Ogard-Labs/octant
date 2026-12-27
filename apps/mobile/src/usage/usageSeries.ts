import { CHART_SERIES_HUES } from "@octant/theme";
import { mixHex } from "@octant/theme/contrast";

/**
 * The series each provider always takes, in the chart order the theme picked
 * for being told apart. A provider keeps its colour whatever else is on the
 * chart, and the hue is the nearest to its own mark's.
 */
const SERIES_SLOTS: ReadonlyArray<string> = ["opencode", "claude-code", "codex", "oh-my-pi", "pi"];

/** The providers in the order their segments stack and their rows stand. */
export function usageSeriesOrder(providerKeys: ReadonlyArray<string>): ReadonlyArray<string> {
  const slot = (key: string) => {
    const index = SERIES_SLOTS.indexOf(key);
    return index === -1 ? SERIES_SLOTS.length : index;
  };
  return [...providerKeys].sort((a, b) => slot(a) - slot(b) || a.localeCompare(b));
}

/**
 * Each provider's colour. A provider the app does not know takes the one series
 * left over; more than one such provider shares the quiet ink, and its name
 * beside the figure tells them apart. Without colour the series are steps of
 * the one ink, in the same order.
 */
export function usageSeriesColors(
  providerKeys: ReadonlyArray<string>,
  look: {
    readonly scheme: "light" | "dark";
    readonly mono: boolean;
    readonly ink: string;
    readonly quiet: string;
    readonly surface: string;
  },
): ReadonlyMap<string, string> {
  const ordered = usageSeriesOrder(providerKeys);
  if (look.mono) {
    // The palest step keeps enough ink to stand off the card.
    const step = ordered.length < 2 ? 0 : 0.55 / (ordered.length - 1);
    return new Map(
      ordered.map((key, index) => [key, mixHex(look.ink, look.surface, index * step)]),
    );
  }
  let unknown = 0;
  return new Map(
    ordered.map((key) => {
      const known = SERIES_SLOTS.indexOf(key);
      const slot = known === -1 ? SERIES_SLOTS.length + unknown++ : known;
      return [key, CHART_SERIES_HUES[slot]?.[look.scheme] ?? look.quiet];
    }),
  );
}
