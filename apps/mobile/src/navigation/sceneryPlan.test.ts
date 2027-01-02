import { describe, expect, it } from "vitest";
import { CLEARS, sceneryPlan, SHORE, startPicture } from "./sceneryPlan";

const PAGE = { kind: "ridges", width: 402, height: 700, covered: 83, tabs: true } as const;
/** The last line that leaves the least room a picture of its own is worth. */
const LAST = PAGE.height - 200 - CLEARS;

describe("what a page shows of the landscape", () => {
  it("has it from the last line to the foot of the screen, and stands on no text", () => {
    for (let end = 0; end <= LAST; end += 7) {
      const plan = sceneryPlan({ ...PAGE, end });
      expect(plan?.picture.pose).toBe("whole");
      expect(plan?.height).toBe(PAGE.height - end);
      // Its dots begin where a line has gone out of sight, and its ground fills the rest.
      expect(plan?.picture.height).toBeLessThanOrEqual(PAGE.height - end - CLEARS);
      expect(plan?.picture.height).toBeGreaterThan(PAGE.height - end - CLEARS - 40);
    }
  });

  it("has the strip behind the tabs where the page is full or its end is not known", () => {
    for (const end of [LAST + 1, 690, 4000, undefined]) {
      const plan = sceneryPlan({ ...PAGE, end });
      expect(plan?.picture).toEqual({ pose: "low", height: 83 + SHORE, composed: 83 + SHORE });
      expect(plan?.height).toBe(83 + SHORE + CLEARS);
    }
  });

  it("has none on a full page without the places, where its own controls may stand", () => {
    expect(sceneryPlan({ ...PAGE, tabs: false, end: 690 })).toBeUndefined();
    expect(sceneryPlan({ ...PAGE, tabs: false, end: undefined })).toBeUndefined();
    expect(sceneryPlan({ ...PAGE, tabs: false, end: 100 })?.picture.pose).toBe("whole");
  });

  it("has none before the page has a size", () => {
    expect(sceneryPlan({ ...PAGE, width: 0, height: 0, end: undefined })).toBeUndefined();
  });

  it("leaves Signal the sky its crest stands in, however little room there is", () => {
    for (let end = 0; end <= LAST; end += 40) {
      const { composed = 0, sky = 0 } =
        sceneryPlan({ ...PAGE, kind: "signal", end })?.picture ?? {};
      expect(sky).toBeGreaterThan(composed * 0.46);
    }
  });

  it("keeps one picture while the room changes by less than a row", () => {
    const pictures = new Set<string>();
    for (let end = 300; end < 340; end += 1)
      pictures.add(JSON.stringify(sceneryPlan({ ...PAGE, end })?.picture));
    expect(pictures.size).toBeLessThanOrEqual(2);
  });
});

describe("the picture behind a page that only starts something", () => {
  it("is quiet over the whole of the words, wherever they stand", () => {
    const width = 402;
    for (const height of [560, 611, 790, 1180])
      for (const words of [
        { middle: 131, width: 300, height: 88 },
        { middle: 277, width: 190, height: 61 },
        { middle: 403, width: 340, height: 140 },
      ]) {
        const { height: tall, quiet: places } = startPicture({ width, height, words });
        const [quiet] = [places].flat();
        if (quiet === undefined) throw new Error("The picture is nowhere quiet.");
        // The picture lies along the page's foot, so its own top is this far down.
        const top = height - tall + quiet.y;
        expect(top - quiet.down).toBeLessThanOrEqual(words.middle - words.height / 2);
        expect(top + quiet.down).toBeGreaterThanOrEqual(words.middle + words.height / 2);
        expect(quiet.x).toBe(width / 2);
        expect(quiet.across).toBeGreaterThanOrEqual(words.width / 2);
      }
  });

  it("stays the same while the words and the page's foot move a little", () => {
    const words = { middle: 240, width: 300, height: 90 };
    const still = startPicture({ width: 402, height: 790, words });
    for (const by of [1, 4, 8])
      expect(
        startPicture({ width: 402, height: 790, words: { ...words, middle: 240 + by } }),
      ).toEqual(still);
  });
});
