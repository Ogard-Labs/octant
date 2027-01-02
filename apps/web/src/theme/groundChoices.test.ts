import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AppBackgroundLandscape } from "@octant/contracts/theme";
import { ZEN_BUILTIN_BACKGROUNDS } from "@octant/contracts/zen";
import { ABSTRACT_PICTURES, PHOTOGRAPHS, photoName, SCENERIES } from "./groundChoices";

describe("the backgrounds there are to choose from", () => {
  it("offers every landscape and every picture, each of them once", () => {
    expect(SCENERIES.map(({ id }) => id).toSorted()).toEqual(
      [...AppBackgroundLandscape.literals].toSorted(),
    );
    expect([...ABSTRACT_PICTURES, ...PHOTOGRAPHS].map(({ id }) => id).toSorted()).toEqual(
      ZEN_BUILTIN_BACKGROUNDS.map(({ id }) => id).toSorted(),
    );
  });

  it("ships a dark and a light print of every picture, and no file that none of them shows", () => {
    const shipped = readdirSync(resolve(process.cwd(), "public/zen-backgrounds"));
    const shown = ZEN_BUILTIN_BACKGROUNDS.flatMap(({ lightSrc, src }) => [src, lightSrc]);
    expect(shown.map((path) => path.replace("zen-backgrounds/", "")).toSorted()).toEqual(
      shipped.toSorted(),
    );
  });

  it.each([
    ["harbour.png", "harbour"],
    ["Summer 2026.03.jpeg", "Summer 2026.03"],
    ["no ending", "no ending"],
    [".webp", ".webp"],
  ])("calls the photo in %s %s", (file, name) => {
    expect(photoName(file)).toBe(name);
  });
});
