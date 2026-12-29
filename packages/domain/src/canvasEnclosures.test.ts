import type { CanvasDefinition } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  canvasEnclosures,
  canvasFontFaceName,
  canvasFontFaceOf,
  canvasShows,
  isCanvasFontFaceOf,
} from "./canvasEnclosures";

const IMAGE = "11111111-1111-4111-8111-111111111111";
const CAPTURE = "22222222-2222-4222-8222-222222222222";
const JOB = "33333333-3333-4333-8333-333333333333";
const definition = (
  blocks: ReadonlyArray<object>,
  fonts: ReadonlyArray<object> = [],
): CanvasDefinition => ({ blocks, designSystem: { fonts } }) as unknown as CanvasDefinition;
const namesOf = (of: CanvasDefinition) => canvasEnclosures(of).map(({ name }) => name);

describe("what a version shows", () => {
  it("is every picture, video and font that it names, each once", () => {
    const picture = { kind: "generated-image", imageId: IMAGE };
    const shown = definition(
      [
        { kind: "rich-text", text: "octant-asset:hero" },
        { kind: "image", generatedImageId: IMAGE },
        { kind: "image", browserCaptureId: CAPTURE },
        { kind: "image", keptImage: { sha256: "ab".repeat(32), byteLength: 5 } },
        // Of a source that the artifact only cites.
        { kind: "image", sourceId: "s1" },
        { kind: "video", generatedVideoJobId: JOB },
        {
          kind: "design",
          assets: [
            { assetId: "one", source: picture },
            { assetId: "two", source: { kind: "project-file", path: "art/Hero.png" } },
          ],
          fonts: [{ family: "Own", source: { kind: "project-file", path: "fonts/own.woff2" } }],
        },
      ],
      [
        {
          family: "Source Serif 4",
          source: { kind: "google-font", weights: [700, 400, 700], italic: true },
        },
        { family: "Own", source: { kind: "project-file", path: "fonts/own.woff2" } },
      ],
    );
    expect(namesOf(shown)).toEqual([
      `generated-image:${IMAGE}`,
      `browser-capture:${CAPTURE}`,
      `kept-image:${"ab".repeat(32)}`,
      `video:${JOB}`,
      "project-file:art/Hero.png",
      "project-file:fonts/own.woff2",
      "google-font:source serif 4|400,700|italic",
    ]);
  });

  it("is nothing for one of text, or one without a design system", () => {
    expect(namesOf(definition([{ kind: "rich-text", text: "Plan" }]))).toEqual([]);
    expect(canvasEnclosures({ blocks: [] } as unknown as CanvasDefinition)).toEqual([]);
  });

  it("tells of any name whether it is of something that the version shows", () => {
    const shows = canvasShows(
      definition(
        [{ kind: "image", generatedImageId: IMAGE }],
        [{ family: "Inter", source: { kind: "google-font", weights: [400] } }],
      ),
    );
    const names = [
      `generated-image:${IMAGE}`,
      canvasFontFaceName("Inter", { weight: "100 900", style: "normal" }),
      canvasFontFaceName("Inter", { weight: "700", style: "normal" }),
      canvasFontFaceName("Inter", { weight: "400", style: "italic" }),
      `generated-image:${CAPTURE}`,
      "project-file:plans/secret.png",
    ];
    expect(names.map(shows)).toEqual([true, true, false, false, false, false]);
  });

  it("tells one font apart from the same with other weights", () => {
    const of = (weights: ReadonlyArray<number> | undefined, italic?: true) =>
      namesOf(
        definition([], [{ family: "Inter", source: { kind: "google-font", weights, italic } }]),
      );
    expect(of([400, 700])).toEqual(of([700, 400]));
    expect(of([400])).not.toEqual(of([400], true));
    expect(of(undefined)).not.toEqual(of([400]));
  });
});

describe("the name of a font face", () => {
  it("is read back for its own family only", () => {
    const face = { weight: "400 700", style: "italic" } as const;
    const name = canvasFontFaceName("Source Serif 4", face);
    expect(canvasFontFaceOf(name, "source serif 4")).toEqual(face);
    expect(canvasFontFaceOf(name, "Source Serif")).toBeUndefined();
    expect(canvasFontFaceOf(`${name}|more`, "Source Serif 4")).toBeUndefined();
    expect(canvasFontFaceOf("google-font:inter|bold|normal", "Inter")).toBeUndefined();
    expect(canvasFontFaceOf("project-file:inter", "Inter")).toBeUndefined();
  });

  it("belongs to a font that was declared with its weight and style", () => {
    const font = { weights: [500], italic: false };
    const upright = (weight: string) => ({ weight, style: "normal" }) as const;
    expect(isCanvasFontFaceOf(font, upright("500"))).toBe(true);
    expect(isCanvasFontFaceOf(font, upright("100 900"))).toBe(true);
    expect(isCanvasFontFaceOf(font, upright("600 900"))).toBe(false);
    expect(isCanvasFontFaceOf(font, { weight: "500", style: "italic" })).toBe(false);
    expect(isCanvasFontFaceOf({ weights: undefined, italic: true }, upright("700"))).toBe(true);
    expect(isCanvasFontFaceOf({ weights: undefined, italic: true }, upright("300"))).toBe(false);
  });
});
