import { contrastRatio } from "./color";
import { HUED_TEXT_ROLES, MINIMUM_CONTRAST, mixHex, quietInksOn, readableAccent } from "./contrast";
import type { ResolvedTheme } from "./fallback";
import type { PictureExtremes } from "./readingVeil";
import { getDefaultToken } from "./tokens";

/**
 * How much of the sidebar's tone lies over the picture's frost on a side panel,
 * in per cent: where Glass stands until a person moves it, and at both ends of
 * its slider. Half of it lets the picture's light and colour in and keeps the
 * panel a step off the page beside it.
 */
export const SIDE_COAT = { thinnest: 30, rests: 50, thickest: 90 } as const;

/** Past this a picture is gone, so an ink a person set too faint does not take it away. */
const THICKEST_FOR_AN_INK = 95;

/**
 * A pull request's colours and a link's, which are the same in every theme. The
 * stylesheet's `--oct-pr-*` and `--oct-link` are the same pairs (octant.css).
 */
export const REQUEST_INKS = {
  light: {
    "pr-open": "#1a7f37",
    "pr-queued": "#9a6700",
    "pr-merged": "#8250df",
    "pr-closed": "#cf222e",
    "pr-draft": "#59636e",
    link: "#0969da",
  },
  dark: {
    "pr-open": "#3fb950",
    "pr-queued": "#d29922",
    "pr-merged": "#a371f7",
    "pr-closed": "#f85149",
    "pr-draft": "#9198a1",
    link: "#4493f8",
  },
} as const;

/** The marks that only have to be told apart: a file's, a folder's, a Project's. */
const MARKS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"].map(
  (hue) => `palette-${hue}`,
);

/**
 * What lies on a panel under its words, as shares of the strong ink: the tint of
 * a control, a file's head and the tray of a switch, and the wash of a chosen row.
 */
const TINT = 0.07;
const CHOSEN_WASH = 0.095;

/** What the panels beside the stage are drawn in while a picture lies behind the whole window. */
export interface SidePanels {
  /** How much of the sidebar's tone lies over the picture's frost, in per cent. */
  readonly coat: number;
  /** The panel where the picture troubles its words most: its lightest spot in dark, its darkest in light. */
  readonly ground: string;
  /** Every ink that speaks on the panels, by its role, as it reads on that ground and its tints. */
  readonly inks: Readonly<Record<string, string>>;
}

/**
 * The side panels over a picture's frost, given its darkest and lightest spot.
 * The coat is the one Glass asks for, and thicker only where the picture is so
 * bright, or so dark in a light window, that the theme's second ink or one of
 * its marks would not read on it. The quieter and the coloured words are then
 * lifted to read on what is left, so a panel can be thinner than the sheet a
 * page is read on. `strength` is how strongly the person has the picture drawn,
 * where the frost was made of the whole of it.
 */
export function sidePanels(
  [darkest, lightest]: PictureExtremes,
  { mode, painted }: Pick<ResolvedTheme, "mode" | "painted">,
  asked: number = SIDE_COAT.rests,
  strength = 1,
): SidePanels {
  const role = (id: string): string => painted[id] ?? getDefaultToken(id, mode);
  const spot = mode === "dark" ? lightest : darkest;
  const under = (coat: number): string => mixHex(spot, role("sidebar"), coat / 100);
  const reads = (coat: number): boolean => {
    const ground = under(coat);
    return (
      contrastRatio(role("text-secondary"), ground) >= MINIMUM_CONTRAST["normal-text"] &&
      MARKS.every((mark) => contrastRatio(role(mark), ground) >= MINIMUM_CONTRAST["non-text"])
    );
  };
  const wanted = Math.ceil(100 - (100 - asked) * strength);
  let coat = wanted;
  while (coat < THICKEST_FOR_AN_INK && !reads(coat)) coat += 1;
  const ground = under(coat);
  const washed = (share: number): string => mixHex(ground, role("text-strong"), share);
  const grounds = [ground, washed(TINT)];
  const quiet = quietInksOn(painted, mode, grounds);
  const spoken = (color: string, under = grounds): string => readableAccent(color, mode, under);
  return {
    coat,
    ground,
    inks: {
      "text-secondary": quiet.secondary,
      "text-muted": quiet.muted,
      ...Object.fromEntries(HUED_TEXT_ROLES.map((id) => [id, spoken(role(id))])),
      // A thread at work says so on the open row too.
      "progress-text": spoken(role("progress-text"), [ground, washed(CHOSEN_WASH)]),
      ...Object.fromEntries(
        Object.entries(REQUEST_INKS[mode]).map(([id, color]) => [id, spoken(color)]),
      ),
    },
  };
}
