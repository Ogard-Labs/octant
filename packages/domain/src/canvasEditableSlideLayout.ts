import type { CanvasEditableSlide } from "./canvasEditableDeck";
import type { CanvasPaperLook } from "./canvasLooks";

/**
 * Where each part of an editable slide stands and how it is set. The
 * PowerPoint writer and the preview in the save dialog both draw from this, so
 * the picture a person approves is the slide the file holds.
 *
 * A 16:9 PowerPoint page is 960 × 540 points. Its 5% horizontal margin and the
 * reading order are the slide kit's.
 */
export const CANVAS_SLIDE_POINTS = { width: 960, height: 540 } as const;

/** The ink of a slide whose look lends none, as a bare hex value. */
export const CANVAS_SLIDE_INK = "1F2328";

export interface CanvasSlideFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CanvasSlideTypography {
  /** Points. */
  readonly size: number;
  readonly bold?: boolean;
  readonly centered?: boolean;
  /** Lines that start with a list marker become bullets. */
  readonly list?: boolean;
}

interface PartBase {
  /** The shape's number in the file: 2 is the title, 4 the body. */
  readonly id: number;
  readonly name: string;
  readonly frame: CanvasSlideFrame;
  readonly style: CanvasSlideTypography;
}

export type CanvasSlidePart =
  | (PartBase & { readonly kind: "text"; readonly text: string })
  | (PartBase & {
      readonly kind: "table";
      readonly rows: ReadonlyArray<ReadonlyArray<string>>;
      readonly rowHeight: number;
    });

/** Colours are bare hex values, as the file writes them. */
export interface CanvasSlidePaint {
  readonly headingFont: string;
  readonly bodyFont: string;
  readonly heading: string;
  readonly text: string;
  /** Behind a table's header row. */
  readonly band: string;
}

export function canvasSlidePaint(look: CanvasPaperLook): CanvasSlidePaint {
  return {
    headingFont: look.headingFont ?? "Arial",
    bodyFont: look.bodyFont ?? "Arial",
    heading: look.heading ?? CANVAS_SLIDE_INK,
    text: look.text ?? CANVAS_SLIDE_INK,
    band: look.band ?? "E9EFFB",
  };
}

/** One paragraph as the slide sets it: a list marker becomes a bullet. */
export function canvasSlideLine(
  text: string,
  style: CanvasSlideTypography,
): { readonly bullet: boolean; readonly content: string } {
  const bullet = style.list === true && /^[-*+]\s+/.test(text);
  return { bullet, content: bullet ? text.replace(/^[-*+]\s+/, "") : text };
}

/** Every part the slide draws, in the file's order. An empty text draws nothing. */
export function canvasEditableSlideParts(
  slide: CanvasEditableSlide,
): ReadonlyArray<CanvasSlidePart> {
  const { body, split } = slide;
  const frame = split
    ? { x: 416, y: 72, width: 496, height: 390 }
    : { x: 48, y: 138, width: 864, height: slide.takeaway ? 246 : 322 };
  const title = split
    ? { x: 48, y: 72, width: 320, height: 158 }
    : { x: 48, y: 52, width: 864, height: 76 };
  const takeaway = split
    ? { x: 48, y: 240, width: 320, height: 222 }
    : { x: 48, y: 392, width: 864, height: 76 };
  const text = (
    id: number,
    name: string,
    value: string,
    place: CanvasSlideFrame,
    style: CanvasSlideTypography,
  ): ReadonlyArray<CanvasSlidePart> =>
    value ? [{ kind: "text", id, name, text: value, frame: place, style }] : [];
  const content = (): ReadonlyArray<CanvasSlidePart> => {
    if (body.kind === "table") {
      const rowHeight = Math.min(54, frame.height / body.rows.length);
      return [
        {
          kind: "table",
          id: 4,
          name: "Table",
          rows: body.rows,
          rowHeight,
          frame: { ...frame, height: body.rows.length * rowHeight },
          style: { size: 14 },
        },
      ];
    }
    if (body.kind === "text")
      return text(4, "Text", body.lines.join("\n"), frame, { size: 22, list: true });
    return [
      ...text(
        4,
        "Value",
        body.value,
        { ...frame, height: 150 },
        { size: 74, bold: true, centered: true },
      ),
      ...(body.label === slide.title
        ? []
        : text(
            5,
            "Label",
            body.label,
            { ...frame, y: 290, height: 82 },
            { size: 24, centered: true },
          )),
    ];
  };
  return [
    ...text(2, "Title", slide.title, title, { size: 30, bold: true }),
    ...text(
      3,
      "Header",
      slide.header,
      { x: 48, y: 22, width: 864, height: 26 },
      { size: 14, bold: true },
    ),
    ...content(),
    ...text(6, "Takeaway", slide.takeaway, takeaway, { size: 18, bold: true }),
    ...text(7, "Footer", slide.footer, { x: 48, y: 478, width: 755, height: 30 }, { size: 14 }),
    ...text(
      8,
      "Position",
      slide.position,
      { x: 834, y: 478, width: 78, height: 30 },
      { size: 14, centered: true },
    ),
  ];
}
