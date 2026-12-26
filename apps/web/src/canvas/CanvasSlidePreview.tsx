import {
  canvasEditableSlideParts,
  canvasSlideLine,
  CANVAS_SLIDE_POINTS,
  type CanvasEditableSlide,
  type CanvasSlidePaint,
  type CanvasSlidePart,
} from "@octant/domain";
import type { CSSProperties } from "react";

/** A length on the slide, in points, at whatever width the preview has. */
function points(value: number): string {
  return `calc(var(--slide-point) * ${String(value)})`;
}

function placeOf({ frame }: CanvasSlidePart): CSSProperties {
  return {
    insetInlineStart: points(frame.x),
    insetBlockStart: points(frame.y),
    inlineSize: points(frame.width),
    blockSize: points(frame.height),
  };
}

function SlidePart(props: { readonly part: CanvasSlidePart; readonly paint: CanvasSlidePaint }) {
  const { part, paint } = props;
  const { style } = part;
  if (part.kind === "table") {
    return (
      <table
        className="canvas-slide-preview__table"
        style={{
          ...placeOf(part),
          color: `#${paint.text}`,
          fontFamily: paint.bodyFont,
          fontSize: points(style.size),
        }}
      >
        <tbody>
          {part.rows.map((row, index) => (
            <tr
              key={index}
              style={{
                blockSize: points(part.rowHeight),
                ...(index === 0
                  ? {
                      background: `#${paint.band}`,
                      color: `#${paint.heading}`,
                      fontFamily: paint.headingFont,
                      fontWeight: 700,
                    }
                  : {}),
              }}
            >
              {row.map((cell, column) =>
                index === 0 ? (
                  <th key={column} scope="col">
                    {cell}
                  </th>
                ) : (
                  <td key={column}>{cell}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  return (
    <div
      className="canvas-slide-preview__text"
      style={{
        ...placeOf(part),
        color: `#${style.bold ? paint.heading : paint.text}`,
        fontFamily: style.bold ? paint.headingFont : paint.bodyFont,
        fontSize: points(style.size),
        fontWeight: style.bold ? 700 : 400,
        textAlign: style.centered ? "center" : "start",
      }}
    >
      {part.text.split(/\r\n?|\n/).map((line, index) => {
        const { bullet, content } = canvasSlideLine(line, style);
        return (
          <p data-bullet={bullet ? "true" : undefined} key={index}>
            {content}
          </p>
        );
      })}
    </div>
  );
}

/**
 * The slides an editable PowerPoint file holds, drawn from the same layout the
 * file is written from. Each stands on white, as the file's page does, in
 * either theme. The words come in reading order: the header before the title.
 */
export function CanvasSlidePreview(props: {
  readonly slides: ReadonlyArray<CanvasEditableSlide>;
  readonly paint: CanvasSlidePaint;
}) {
  return (
    <ol className="canvas-slide-preview">
      {props.slides.map((slide, index) => {
        const parts = canvasEditableSlideParts(slide);
        return (
          <li aria-label={`Slide ${String(index + 1)}`} key={index}>
            <div
              className="canvas-slide-preview__page"
              style={{
                aspectRatio: `${String(CANVAS_SLIDE_POINTS.width)} / ${String(CANVAS_SLIDE_POINTS.height)}`,
              }}
            >
              {[
                ...parts.filter((part) => part.name === "Header"),
                ...parts.filter((part) => part.name !== "Header"),
              ].map((part) => (
                <SlidePart key={part.id} paint={props.paint} part={part} />
              ))}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
