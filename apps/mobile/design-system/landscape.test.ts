import { AppBackgroundLandscape } from "@octant/contracts/theme";
import { contrastRatio } from "@octant/theme/color";
import { printLandscape } from "@octant/theme/landscape";
import { endsAtItsSides, filling, landOf } from "@octant/theme/landscape-frame";
import { describe, expect, it } from "vitest";
import {
  keptLandscape,
  landscapeDot,
  landscapeImage,
  landscapeKey,
  landscapeSheet,
  lightIn,
  sheetBelow,
  sheetGround,
  toneAt,
  type LandscapeImageInput,
} from "./landscape";
import { pageGrounds } from "./pageGrounds";
import { openRow } from "./theme";
import type { MobileThemePresetId } from "./themeTypes";
import { colorsForScheme, MOBILE_THEME_PRESETS, type ThemeColors } from "./tokens";

const KINDS = AppBackgroundLandscape.literals;
const SCHEMES = ["dark", "light"] as const;

const ridges: LandscapeImageInput = {
  look: { kind: "ridges", cell: 4, dark: true, grey: false, page: "#131417" },
  frame: { pose: "low", width: 80, height: 60, composed: 60, light: 0.6 },
  ratio: 2,
};

/** What a page over a landscape stands on, in every theme and over every landscape. */
function* everyPage(scheme: (typeof SCHEMES)[number]) {
  for (const { id } of MOBILE_THEME_PRESETS)
    for (const kind of KINDS) {
      const page = pageGrounds({
        chosen: { kind, cell: 4 },
        background: `landscape-${kind}`,
        accentStyle: "colour",
        reduceTransparency: false,
        scheme,
        paint: (lit) =>
          colorsForScheme(scheme, "colour", undefined, {
            presetId: String(id) as MobileThemePresetId,
            lit,
          }),
      });
      yield { name: `${id} ${kind}`, page };
    }
}

/** What says something by itself: text, a state and a link. */
const inksOf = (colors: ThemeColors) =>
  [
    "textPrimary",
    "textSecondary",
    "textTertiary",
    "accent",
    "link",
    "danger",
    "success",
    "warning",
    "progress",
  ].map((role) => [role, colors[role as keyof ThemeColors]] as const);

describe("a landscape on the phone", () => {
  it.each(SCHEMES)("keeps its quietest text readable on every page in %s", (scheme) => {
    const faint: Array<string> = [];
    for (const presetId of MOBILE_THEME_PRESETS.map(({ id }) => String(id) as MobileThemePresetId))
      for (const accentStyle of ["colour", "mono"] as const) {
        const colors = colorsForScheme(scheme, accentStyle, undefined, { presetId });
        for (const kind of KINDS)
          for (const page of [colors.canvas, colors.sidebar]) {
            const grey = accentStyle === "mono";
            const look = { kind, cell: 4, dark: scheme === "dark", grey, page } as const;
            for (const tone of landscapeSheet(look, colors.textTertiary)) {
              const ratio = contrastRatio(colors.textTertiary, tone);
              if (ratio < 4.5) faint.push(`${presetId} ${accentStyle} ${kind} ${tone} ${ratio}`);
            }
          }
      }
    expect(faint).toEqual([]);
  });

  it.each(SCHEMES)("says what state a thread is in on every page in %s", (scheme) => {
    const colors = colorsForScheme(scheme);
    const inks = [colors.progress, colors.warning, colors.danger, colors.success, colors.accent];
    const faint = KINDS.flatMap((kind) =>
      [colors.canvas, colors.sidebar].flatMap((page) =>
        landscapeSheet(
          { kind, cell: 4, dark: scheme === "dark", grey: false, page },
          colors.textTertiary,
        )
          .flatMap((tone) => inks.map((ink) => ({ ink, kind, ratio: contrastRatio(ink, tone) })))
          .filter(({ ratio }) => ratio < 4.5),
      ),
    );
    expect(faint).toEqual([]);
  });

  it.each(SCHEMES)("keeps every fill apart from the page at every height in %s", (scheme) => {
    const lost: Array<string> = [];
    for (const { name, page } of everyPage(scheme)) {
      const { colors, sheet, sidebarSheet } = page;
      const strong = (on: string) => contrastRatio(colors.textStrong, on);
      const past = (role: string, fill: string, under: ReadonlyArray<string>, step: number) => {
        // Nearer the ink than anything under it, so it is a lighter fill at one
        // height of the page and never a darker one at the next.
        const nearest = Math.min(...under.map(strong));
        if (nearest < strong(fill) * step) lost.push(`${name}: ${role} ${nearest / strong(fill)}`);
      };
      past("card", colors.surfaceSolid, sheet, 1.05);
      past("message", colors.userBubble, sheet, 1.1);
      past("control", colors.control, [...sheet, colors.surfaceSolid], 1.1);
      past("selection", colors.selection, [...sheet, ...sidebarSheet, colors.surfaceSolid], 1.1);
      const open = openRow({ ...page, scheme });
      past("open row", open.selection, sidebarSheet, 1.1);
    }
    expect(lost).toEqual([]);
  });

  it.each(SCHEMES)("keeps every ink readable on every fill over it in %s", (scheme) => {
    const faint: Array<string> = [];
    for (const { name, page } of everyPage(scheme)) {
      const { colors, sheet, sidebarSheet } = page;
      const open = openRow({ ...page, scheme });
      const grounds = [
        ...sheet,
        ...sidebarSheet,
        colors.surfaceSolid,
        colors.surfaceElevatedSolid,
        colors.composer,
        colors.control,
        colors.selection,
        colors.userBubble,
      ];
      const reads = (on: ReadonlyArray<string>, inks: ReturnType<typeof inksOf>) => {
        for (const [role, ink] of inks)
          for (const ground of on)
            if (contrastRatio(ink, ground) < 4.5) faint.push(`${name}: ${role} on ${ground}`);
      };
      reads(grounds, inksOf(colors));
      reads([open.selection], inksOf(open));
    }
    expect(faint).toEqual([]);
  });

  it("gives a thread's foot the page's own tones from where it begins", () => {
    const sheet = landscapeSheet(ridges.look, "#8f8f95");
    for (const share of [0, 0.37, 0.8, 0.96]) {
      const below = sheetBelow(sheet, share);
      expect(below[0]).toBe(toneAt(sheet, share));
      expect(below.at(-1)).toBe(sheet.at(-1));
      expect(below.length).toBeGreaterThan(1);
    }
    expect(sheetBelow(sheet, 0)).toEqual(sheet);
    expect(sheetBelow(sheet, 1)).toEqual([sheet.at(-1)]);
    expect(sheetBelow(["#102030"], 0.4)).toEqual(["#102030"]);
  });

  it("paints a page with one tone flat, and with several from top to foot", () => {
    expect(sheetGround(["#102030"])).toEqual({ backgroundColor: "#102030" });
    expect(sheetGround(["#102030", "#203040"])).toEqual({
      backgroundColor: "#102030",
      backgroundImage: "linear-gradient(to bottom, #102030, #203040)",
    });
  });

  it("lets the picture shine through the page", () => {
    const sheet = landscapeSheet(ridges.look, "#8f8f95");
    expect(new Set(sheet).size).toBeGreaterThan(4);
    expect(toneAt(sheet, 0)).toBe(sheet[0]);
    expect(toneAt(sheet, 1)).toBe(sheet.at(-1));
    expect(toneAt(sheet, 7)).toBe(sheet.at(-1));
    expect(toneAt(["#102030"], 0.4)).toBe("#102030");
  });

  it("stands the things at a picture's sides where the frame ends", () => {
    for (const kind of KINDS) {
      const { aside, light } = lightIn(kind, 402);
      if (endsAtItsSides(kind)) expect([light, aside]).toEqual([0.5, 201]);
      else expect(aside).toBeUndefined();
      expect(light).toBeGreaterThanOrEqual(0.5);
    }
  });

  it("runs Signal's ribbon from one side of a page to the other", () => {
    for (const [width, height] of [
      [320, 200],
      [402, 280],
      [402, 480],
      [820, 320],
    ] as const)
      for (const dark of [true, false]) {
        const print = printLandscape({
          ...filling(height, landOf("signal", 0.8)),
          ...lightIn("signal", width),
          kind: "signal",
          dark,
          grey: false,
          page: dark ? "#000000" : "#ffffff",
          width,
          cell: 4,
          levels: 8,
        });
        // How far the picture is from its page, from one share of its width to another.
        const inked = (from: number, to: number) => {
          let sum = 0;
          let dots = 0;
          for (let at = 0; at < print.rgba.length; at += 4) {
            const across = ((at / 4) % print.columns) / print.columns;
            if (across < from || across >= to) continue;
            dots += 1;
            if (print.rgba[at + 3] === 0) continue;
            for (const shade of print.rgba.slice(at, at + 3)) sum += dark ? shade : 255 - shade;
          }
          return sum / dots;
        };
        expect(inked(0, 0.25) / inked(0, 1)).toBeGreaterThan(0.4);
        expect(inked(0.9, 1) / inked(0, 1)).toBeGreaterThan(0.4);
      }
  });

  it("takes the nearest of the three sizes of dot", () => {
    expect([2, 3, 4, 5, 6, 16].map(landscapeDot)).toEqual([3, 3, 4, 6, 6, 6]);
  });

  it("prints a picture once, and keeps the ones in use", () => {
    const key = landscapeKey(ridges);
    expect(keptLandscape(key)).toBeUndefined();
    const printed = landscapeImage(ridges);
    expect(printed.uri.startsWith("data:image/png;base64,iVBORw0KGgo")).toBe(true);
    expect({ width: printed.width, height: printed.height }).toEqual({ width: 80, height: 60 });
    for (let at = 0; at < 9; at += 1) {
      landscapeImage({ ...ridges, frame: { ...ridges.frame, width: 84 + at * 4 } });
      expect(landscapeImage(ridges)).toBe(printed);
    }
    for (let at = 0; at < 10; at += 1)
      landscapeImage({ ...ridges, frame: { ...ridges.frame, height: 64 + at * 4 } });
    expect(keptLandscape(key)).toBeUndefined();
  });
});
