import type { CanvasEditableSlide } from "./canvasEditableDeck";
import {
  CANVAS_SLIDE_INK,
  canvasEditableSlideParts,
  canvasSlideLine,
  canvasSlidePaint,
  type CanvasSlideFrame,
  type CanvasSlidePaint,
  type CanvasSlidePart,
  type CanvasSlideTypography,
} from "./canvasEditableSlideLayout";
import type { CanvasPaperLook } from "./canvasLooks";

function emu(points: number): string {
  return String(Math.round(points * 12_700));
}

function bounds(box: CanvasSlideFrame): string {
  return `<a:off x="${emu(box.x)}" y="${emu(box.y)}"/><a:ext cx="${emu(box.width)}" cy="${emu(box.height)}"/>`;
}

type Escape = (text: string, fallback: string) => string;

function paragraph(
  text: string,
  style: CanvasSlideTypography,
  paint: CanvasSlidePaint,
  escape: Escape,
): string {
  const { bullet, content } = canvasSlideLine(text, style);
  const face = style.bold ? paint.headingFont : paint.bodyFont;
  const color = style.bold ? paint.heading : paint.text;
  return (
    (bullet
      ? '<a:p><a:pPr marL="304800" indent="-304800"><a:buChar char="•"/></a:pPr>'
      : `<a:p><a:pPr algn="${style.centered ? "ctr" : "l"}"><a:buNone/></a:pPr>`) +
    `<a:r><a:rPr sz="${String(style.size * 100)}" b="${style.bold ? "1" : "0"}">` +
    `<a:solidFill><a:srgbClr val="${escape(color, CANVAS_SLIDE_INK)}"/></a:solidFill>` +
    `<a:latin typeface="${escape(face, "Arial")}"/></a:rPr>` +
    `<a:t>${escape(content, content.trim() ? "[redacted]" : "")}</a:t></a:r></a:p>`
  );
}

function table(
  part: Extract<CanvasSlidePart, { kind: "table" }>,
  paint: CanvasSlidePaint,
  escape: Escape,
): string {
  const { rows, frame, rowHeight, style } = part;
  const columns = rows[0]?.length ?? 1;
  const width = emu(frame.width / columns);
  const body = rows.map((row, index) => {
    const fill = index === 0 ? paint.band : "FFFFFF";
    const cells = row.map(
      (cell) =>
        "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>" +
        paragraph(cell, { ...style, bold: index === 0 }, paint, escape) +
        '</a:txBody><a:tcPr anchor="ctr">' +
        `<a:solidFill><a:srgbClr val="${escape(fill, "FFFFFF")}"/></a:solidFill></a:tcPr></a:tc>`,
    );
    return `<a:tr h="${emu(rowHeight)}">${cells.join("")}</a:tr>`;
  });
  return (
    '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Table"/>' +
    "<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>" +
    `<p:xfrm>${bounds(frame)}</p:xfrm>` +
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">' +
    '<a:tbl><a:tblPr firstRow="1"/><a:tblGrid>' +
    `<a:gridCol w="${width}"/>`.repeat(columns) +
    `</a:tblGrid>${body.join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
  );
}

function box(
  part: Extract<CanvasSlidePart, { kind: "text" }>,
  paint: CanvasSlidePaint,
  escape: Escape,
): string {
  const { id, name, frame, style, text } = part;
  const placeholder =
    id === 2 ? '<p:ph type="title"/>' : id === 4 ? '<p:ph type="body" idx="1"/>' : "";
  const lines = text.split(/\r\n?|\n/).map((line) => paragraph(line, style, paint, escape));
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${String(id)}" name="${name}"/>` +
    (placeholder
      ? `<p:cNvSpPr/><p:nvPr>${placeholder}</p:nvPr>`
      : '<p:cNvSpPr txBox="1"/><p:nvPr/>') +
    `</p:nvSpPr><p:spPr><a:xfrm>${bounds(frame)}</a:xfrm>` +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>' +
    '<p:txBody><a:bodyPr anchor="ctr" lIns="0" tIns="0" rIns="0" bIns="0"><a:normAutofit/></a:bodyPr>' +
    `<a:lstStyle/>${lines.join("")}</p:txBody></p:sp>`
  );
}

/** Native shapes only. A picture never hides a heading or replaces an unsupported body. */
export function editableSlideShapes(
  slide: CanvasEditableSlide,
  look: CanvasPaperLook,
  escape: Escape,
): string {
  const paint = canvasSlidePaint(look);
  return canvasEditableSlideParts(slide)
    .map((part) => (part.kind === "table" ? table(part, paint, escape) : box(part, paint, escape)))
    .join("");
}
